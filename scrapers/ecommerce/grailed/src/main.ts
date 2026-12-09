import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { GrailedClient } from './utils/grailedClient.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';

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

// ── Proxy setup: Apify Residential by default (US), platform-configurable ────
const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: 'US',
    },
);

// Pre-build a small pool of sticky sessions for connection reuse and safe
// parallelism; workers round-robin across them instead of opening one
// connection per task.
const SESSION_POOL_SIZE = 8;
const sessionPool: string[] = [];
if (proxyConfiguration) {
    for (let i = 0; i < SESSION_POOL_SIZE; i++) {
        try {
            const url: string | undefined = await proxyConfiguration.newUrl();
            if (!url) break;
            sessionPool.push(url);
        } catch {
            break;
        }
    }
    if (sessionPool.length) {
        log.info(`Connection pool ready (${sessionPool.length} session(s))`);
    }
}

let sessionIndex = 0;
const getProxyUrl = (): string | undefined => {
    if (!sessionPool.length) return undefined;
    const url = sessionPool[sessionIndex % sessionPool.length];
    sessionIndex += 1;
    return url;
};

const client = new GrailedClient({
    getProxyUrl,
    log: (message) => log.info(message),
});

const result = await runActor(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => {
        try {
            return await pushDataAndCharge(record);
        } catch {
            // Budget exhausted with nothing written — stop the run.
            return false;
        }
    },
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

await Actor.setValue('OUTPUT', result);
log.info(
    `Saved ${result.totalPushed} record(s)`
    + (result.spendingLimitReached ? ' (spending limit reached)' : '')
    + (result.paywall.limited ? ' (free-tier cap applied)' : '')
    + (result.paywall.blocked ? ' (free-tier blocked)' : '')
    + (result.featureErrors.length ? ` — some sections stopped early: ${[...new Set(result.featureErrors)].join(', ')}` : ''),
);

if (result.paywall.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit('This Actor requires a paid Apify plan. Upgrade your plan to access live resale data.');
} else if (result.paywall.limited) {
    await Actor.exit(
        `Free tier active — results capped at ${result.paywall.freeTierMaxItems}. `
        + 'Upgrade to a paid Apify plan for unlimited vintage and thrift data exports.',
    );
} else if (result.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
