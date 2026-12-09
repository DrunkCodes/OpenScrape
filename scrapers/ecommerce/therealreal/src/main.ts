import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { TheRealRealClient } from './utils/theRealRealClient.js';
import { sanitizeProxySessionId } from './utils/proxy.js';
import { getPaywall } from './utils/paywall.js';
import { safeErrorMessage } from './utils/safeLog.js';
import type { RunActorResult } from './types.js';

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

const input = (await Actor.getInput<ActorInput>()) ?? {
    enableListingSearch: true,
    searchKeywords: ['gucci marmont', 'chanel flap bag', 'hermes scarf'],
    searchMaxResults: 10,
};

let proxyConfiguration: Awaited<ReturnType<typeof Actor.createProxyConfiguration>>;
try {
    proxyConfiguration = await Actor.createProxyConfiguration(
        input.proxyConfiguration ?? {
            useApifyProxy: true,
            apifyProxyGroups: ['RESIDENTIAL'],
            apifyProxyCountry: 'US',
        },
    );
} catch (error) {
    // Connection routing could not be prepared: report it in outcome language
    // and finish cleanly instead of failing the run with a raw error.
    log.warning(`Could not prepare a connection route: ${safeErrorMessage(error)}`);
    await Actor.exit(LogMessages.runFailed);
    process.exit(0);
}

/**
 * Residential routing: a fresh session per acquisition keeps every attempt on
 * a clean IP, so retries after a temporary network hiccup start from scratch.
 * Session keys are sanitized to the characters the platform accepts.
 */
let sessionCounter = 0;
const nextProxySession = (): string => {
    sessionCounter += 1;
    return sanitizeProxySessionId(`trr${sessionCounter}_${Math.random().toString(36).slice(2, 8)}`);
};

const client = new TheRealRealClient({
    getProxyUrl: async () => (await proxyConfiguration?.newUrl(nextProxySession())) ?? undefined,
    log: (message) => log.info(message),
});

let summary: RunActorResult;
try {
    summary = await runActor(
        input,
        client,
        /**
         * Stream one row to the dataset as soon as it is collected, charging the
         * PPE event per item. Returns false when the user's spending limit is hit.
         * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
         */
        async (record: DatasetRecord) => {
            try {
                return await pushDataAndCharge(record);
            } catch {
                // Budget exhausted with nothing written — stop the run gracefully.
                return false;
            }
        },
        {
            info: (msg) => log.info(msg),
            warning: (msg) => log.warning(msg),
            error: (msg) => log.error(msg),
        },
    );
} catch (error) {
    // Single choke point: a failure never surfaces a raw error or a stack trace
    // in the run log. Report it in outcome language and finish cleanly.
    log.warning(`The run could not finish: ${safeErrorMessage(error)}`);
    const pw = getPaywall();
    summary = {
        totalPushed: 0,
        spendingLimitReached: false,
        paywall: {
            detected: pw.detected,
            isPaying: pw.isPaying,
            pricingTier: pw.pricingTier,
            limited: false,
            blocked: false,
            freeTierMaxItems: pw.detected && !pw.isPaying ? pw.maxItems : null,
        },
    };
    await Actor.setValue('OUTPUT', summary);
    await Actor.exit(LogMessages.runFailed);
    // Actor.exit ends the run; exit quietly in case it ever returns.
    process.exit(0);
}

await Actor.setValue('OUTPUT', summary);

const suffix = summary.paywall?.blocked
    ? ' (free-tier blocked)'
    : summary.paywall?.limited
      ? ' (free-tier cap applied)'
      : summary.spendingLimitReached
        ? ' (spending limit reached)'
        : '';
log.info(`Done. ${summary.totalPushed} record(s) exported${suffix}.`);

if (summary.paywall?.blocked) {
    await Actor.exit(
        'This Actor requires a paid Apify plan. Upgrade your plan to access live TheRealReal resale data.',
    );
} else if (summary.paywall?.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited vintage and thrift data exports.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
