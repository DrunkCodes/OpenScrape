/**
 * Shopify Real-Time Data Scraper — platform entry point.
 */

import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { applyFreeTier } from './utils/paywall.js';
import { runActor, validateInput } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, RunSummary } from './types.js';
import { ShopifyClient } from './utils/client.js';
import { sendWebhook } from './utils/webhook.js';
import { safeFailureMessage, describeInputOrFailure } from './utils/errorHygiene.js';

await Actor.init();

try {
    if (isPayPerEventRun()) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableDirectoryBrowse: true,
        searchTasks: [{ niche: 'clothing', maxResults: 10 }],
        enableLeadDetails: true,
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
    // Only our own fixed input sentence may be shown; anything else is rebuilt.
    const message = describeInputOrFailure(error);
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
    await Actor.exit({ exitCode: 1, statusMessage: message });
}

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
    await Actor.exit(
        'Upgrade to a paid Apify plan to run this Actor. Free accounts cannot export data in block mode.',
    );
}

// ── Connection setup ───────────────────────────────────────────────────────
// Platform runs always use the Apify connection (residential, US by default
// from the input schema). The owner-side connection settings are a local
// development and testing convenience only and are deliberately never read
// here, so a platform run can never pick up a testing connection by accident.
//
// The connection string is used exactly as the platform produces it. Parsing
// and rebuilding it breaks its authentication and silently yields an empty run.
let apifyProxy: Awaited<ReturnType<typeof Actor.createProxyConfiguration>> | undefined;

if (rawInput?.proxyConfiguration) {
    try {
        apifyProxy = (await Actor.createProxyConfiguration(rawInput.proxyConfiguration)) ?? undefined;
    } catch {
        apifyProxy = undefined;
    }
}

if (apifyProxy) {
    const cfg = rawInput?.proxyConfiguration ?? {};
    const groups = (cfg.apifyProxyGroups ?? []).join('+').toUpperCase();
    const region = (cfg.apifyProxyCountry || 'US').toUpperCase();
    const kind = groups || (cfg.proxyUrls?.length ? 'CUSTOM' : 'APIFY');
    log.info(`Apify connection configured (${kind}, region: ${region})`);
} else {
    log.warning('No connection configured — the run will continue without one.');
}

const client = new ShopifyClient({
    getProxyUrl: apifyProxy ? async () => (await apifyProxy!.newUrl()) || undefined : undefined,
});

let spendingLimitReached = false;
let webhookFailures = 0;

// ── Run: stream every row as it is collected ───────────────────────────────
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
        'No results were collected for this input. Check the search terms, or try again later.',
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
