import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { KleinanzeigenClient } from './utils/kleinanzeigenClient.js';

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
    searchKeywords: ['carhartt detroit jacket', 'vintage 90s levis 501', 'patagonia fleece'],
    searchMaxResults: 10,
};

// Kleinanzeigen is a Germany-only marketplace — residential egress is always DE.
const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: 'DE',
    },
);

// Sticky session pool: a small set of stable egress sessions built once per
// run. Stable sessions keep catalog sessions (and their connection pools)
// warm and avoid a fresh handshake on every request.
const PROXY_SESSION_SLOTS = 6;
const sessionUrls: string[] = [];
for (let i = 0; i < PROXY_SESSION_SLOTS; i++) {
    try {
        const url = await proxyConfiguration?.newUrl(String(i));
        if (url) sessionUrls.push(url);
    } catch {
        /* fall back to per-request routing below */
    }
}
let sessionCounter = 0;

const client = new KleinanzeigenClient({
    getProxyUrl: async () => {
        if (sessionUrls.length) {
            return sessionUrls[sessionCounter++ % sessionUrls.length];
        }
        return (await proxyConfiguration?.newUrl()) ?? undefined;
    },
    log: (message) => log.info(message),
});

const summary = await runActor(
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
    await Actor.exit('This Actor requires a paid Apify plan. Upgrade your plan to access live Kleinanzeigen resale data.');
} else if (summary.paywall?.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited vintage and thrift data exports.');
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
