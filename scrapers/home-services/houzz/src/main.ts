/**
 * Houzz Real-Time Scraper — platform entry point.
 *
 * Monetization: pay-per-event (a `result` event per dataset row) with a
 * free-tier gate for non-paying users (see utils/paywall.ts) and strict
 * respect for the user's per-run spending limit.
 *
 * Output: every row streams to the dataset the moment it is ready, and the
 * run's OUTPUT carries a paywall summary for transparency.
 */
import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { applyFreeTier } from './utils/paywall.js';
import { runActor, validateInput } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, RunSummary } from './types.js';
import { HouzzClient } from './utils/client.js';
import { buildProxyUrl, describeProxyRouting, newSessionToken, readProxyEnv } from './utils/proxy.js';
import { sendWebhook } from './utils/webhook.js';
import { safeFailureMessage } from './utils/errorHygiene.js';

await Actor.init();

// PPE: the monetization event name must match Apify Console (default: `result`).
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (isPayPerEventRun()) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

// Fallback only when a run starts with no input at all — mirrors the prefilled
// input shown in the Console (one small starter search).
const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableSearch: true,
        searchTasks: [{ query: 'general-contractor', location: 'Austin, TX', maxResults: 10 }],
        maxResultsPerTask: 10,
        enableLeadDetails: true,
        maxItems: 10,
    } satisfies ActorInput);

const input = normalizeInput(rawInput);

// ── Free-tier gate: applied before any collection work or per-result charge ──
const paywall = applyFreeTier(input.maxItems);
input.maxItems = paywall.effectiveMaxItems;

if (paywall.detected) {
    const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
    if (paywall.isPaying) {
        log.info('Paying user — full output.');
    } else if (paywall.blocked) {
        log.warning(
            `This Actor requires a paid Apify plan${tier}. No data will be exported — ` +
                `free accounts cannot run it. Upgrade your Apify plan to access the data.`,
        );
    } else {
        log.warning(
            `Free tier active — results are capped at ${paywall.freeTierMaxItems} per run${tier}. ` +
                `Upgrade to a paid Apify plan to get full, unlimited data.`,
        );
    }
}

try {
    validateInput(input);
} catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(message);
    const emptySummary: RunSummary = {
        totalPushed: 0,
        spendingLimitReached: false,
        stoppedReason: paywall.blocked ? 'free_tier_blocked' : 'completed',
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            blocked: paywall.blocked,
            limited: paywall.limited,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
        errors: [],
    };
    await Actor.setValue('OUTPUT', emptySummary);
    await Actor.exit(
        paywall.blocked
            ? 'This Actor requires a paid Apify plan. Upgrade to run it.'
            : `Input error: ${message}`,
    );
    process.exit(0);
}

// Block mode exits right after input validation — before any collection work
// and before any per-result charging.
if (paywall.blocked) {
    const blockedSummary: RunSummary = {
        totalPushed: 0,
        spendingLimitReached: false,
        stoppedReason: 'free_tier_blocked',
        paywall: {
            detected: true,
            isPaying: false,
            pricingTier: paywall.pricingTier,
            blocked: true,
            limited: false,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
        errors: [],
    };
    await Actor.setValue('OUTPUT', blockedSummary);
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot run it — upgrade to get the data.',
    );
    process.exit(0);
}

// ── Connection ──────────────────────────────────────────────────────────────
// The owner-configured pool is preferred (it is the proven path for this
// source); the platform proxy chosen in the run input is the fallback.
// Neither path ever logs its address — a connection string embeds credentials.
const envConfig = readProxyEnv();
let platformProxy: Awaited<ReturnType<typeof Actor.createProxyConfiguration>> | undefined;
let ownerPool = false;

if (envConfig) {
    ownerPool = true;
    log.info(describeProxyRouting(envConfig));
} else {
    try {
        platformProxy = await Actor.createProxyConfiguration({
            ...rawInput.proxyConfiguration,
            apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups?.length
                ? rawInput.proxyConfiguration.apifyProxyGroups
                : ['RESIDENTIAL'],
            apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
        });
    } catch {
        platformProxy = undefined;
    }

    if (platformProxy) {
        log.info('Proxy connection ready.');
    } else {
        log.warning('No proxy configured — collection may be unreliable.');
    }
}

let sessionToken = newSessionToken();
const getProxyUrl = async (): Promise<string | undefined> => {
    if (ownerPool && envConfig) {
        // Long scrapes stay healthy by minting a fresh session per request.
        sessionToken = newSessionToken();
        return buildProxyUrl(envConfig, sessionToken);
    }
    if (platformProxy) return (await platformProxy.newUrl()) ?? undefined;
    return undefined;
};

const client = new HouzzClient({
    getProxyUrl,
    poolSize: envConfig?.poolSize ?? 6,
    log: {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
});

let spendingLimitReached = false;
let webhookFailures = 0;

// ── Run: stream every row as it is collected (incremental push + charge) ────
let summary: RunSummary;
try {
    const result = await runActor(
        input,
        client,
        {
            pushData: async (record) => {
                const ok = await pushDataAndCharge(record);
                if (!ok) spendingLimitReached = true;
                if (input.webhookUrl && ok) {
                    const delivered = await sendWebhook(record, input.webhookUrl, input.webhookFormat, (m) =>
                        log.warning(m),
                    );
                    if (delivered === false) webhookFailures += 1;
                }
                return ok;
            },
            log: {
                info: (message) => log.info(message),
                warning: (message) => log.warning(message),
                error: (message) => log.error(message),
            },
        },
        {
            onProgress: (pushed) => log.info(`Progress: ${pushed} result(s) exported.`),
        },
    );

    summary = {
        totalPushed: result.totalPushed,
        spendingLimitReached,
        stoppedReason: spendingLimitReached
            ? 'spending_limit'
            : result.stoppedReason === 'max_items' && paywall.limited
              ? 'free_tier_limit'
              : result.stoppedReason === 'max_items'
                ? 'max_items'
                : 'completed',
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            blocked: false,
            limited: paywall.limited,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
        errors: [],
    };
} catch (error) {
    // House rule: never forward a raw error — rebuild it into a fixed sentence.
    const message = safeFailureMessage(error);
    log.error(message);
    summary = {
        totalPushed: 0,
        spendingLimitReached,
        stoppedReason: 'completed',
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            blocked: false,
            limited: paywall.limited,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
        errors: [message],
    };
}

await Actor.setValue('OUTPUT', summary);

const notes: string[] = [];
if (summary.spendingLimitReached) notes.push('spending limit reached');
if (summary.paywall.limited) notes.push('free-tier cap applied');
if (webhookFailures > 0) notes.push(`${webhookFailures} webhook delivery failure(s)`);
log.info(
    `Done. Exported ${summary.totalPushed} result(s).` + (notes.length ? ` (${notes.join(', ')})` : ''),
);

if (summary.totalPushed === 0 && !summary.spendingLimitReached) {
    log.warning(
        'No results were collected for this input. Check the category and location, or try again later.',
    );
}

if (summary.paywall.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited data.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
