/**
 * Healthgrades Real-Time Data — platform entry point.
 *
 * Monetization: pay-per-event ("result" event per dataset row) with a
 * free-tier gate for non-paying users (see utils/paywall.ts) and strict
 * respect for the user's per-run spending limit.
 */
import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { applyFreeTier } from './utils/paywall.js';
import { runActor, validateInput } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, RunSummary } from './types.js';
import { HealthgradesClient } from './utils/client.js';
import { sendWebhook } from './utils/webhook.js';
import { safeFailureMessage } from './utils/errorHygiene.js';

await Actor.init();

// PPE: monetization event name must match Apify Console (default: `result`).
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

// Fallback only when a run is started with no input at all — mirrors the
// prefilled input shown in the Console (one small starter search).
const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableSearch: true,
        searchTasks: [{ query: 'dermatologist', location: 'Miami, FL', maxResults: 10 }],
        maxResultsPerQuery: 10,
        enableLeadDetails: true,
        maxItems: 10,
    } satisfies ActorInput);

const input = normalizeInput(rawInput);

// ── Free-tier gate: applied before any scraping work or per-result charging ──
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
    log.error(error instanceof Error ? error.message : String(error));
    const emptySummary: RunSummary = {
        totalPushed: 0,
        requestsMade: 0,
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
            : `Input error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(0);
}

// Block mode exits right after input validation — before any scraping work
// and before any per-result charging.
if (paywall.blocked) {
    const blockedSummary: RunSummary = {
        totalPushed: 0,
        requestsMade: 0,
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
    await Actor.exit('This Actor requires a paid Apify plan. Free accounts cannot run it — upgrade to get the data.');
    process.exit(0);
}

// ── Proxy ──
const proxyInput = {
    ...rawInput.proxyConfiguration,
    useApifyProxy: rawInput.proxyConfiguration?.useApifyProxy !== false && !rawInput.proxyConfiguration?.proxyUrls?.length,
    apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups?.length
        ? rawInput.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
};

let getProxyUrl: () => Promise<string | undefined> = async () => undefined;
try {
    if (proxyInput.proxyUrls?.length) {
        const urls = proxyInput.proxyUrls;
        let index = 0;
        getProxyUrl = async () => {
            const url = urls[index % urls.length];
            index += 1;
            return url;
        };
    } else {
        const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);
        if (proxyConfiguration) {
            // A fresh session per request keeps long scrapes healthy.
            getProxyUrl = async () => (await proxyConfiguration.newUrl()) ?? undefined;
        }
    }
} catch {
    log.warning('Connection setup failed — continuing with a direct connection.');
}

const client = new HealthgradesClient({
    getProxyUrl,
    log: {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
});

let spendingLimitReached = false;
let webhookFailures = 0;

// ── Run: stream results as they are scraped (incremental push + charge) ──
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
            getProxyUrl,
            onProgress: (pushed) => log.info(`Progress: ${pushed} provider(s) exported.`),
        },
    );

    summary = {
        totalPushed: result.totalPushed,
        requestsMade: client.totalRequests,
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
    // House rule: never forward a raw error — rebuild into a fixed sentence.
    log.error(safeFailureMessage(error));
    summary = {
        totalPushed: 0,
        requestsMade: client.totalRequests,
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
        errors: [safeFailureMessage(error)],
    };
}

await Actor.setValue('OUTPUT', summary);

const notes: string[] = [];
if (summary.spendingLimitReached) notes.push('spending limit reached');
if (summary.paywall.limited) notes.push('free-tier cap applied');
if (webhookFailures > 0) notes.push(`${webhookFailures} webhook delivery failure(s)`);
log.info(
    `Done. Exported ${summary.totalPushed} provider(s).` + (notes.length ? ` (${notes.join(', ')})` : ''),
);

if (summary.paywall.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited data.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
