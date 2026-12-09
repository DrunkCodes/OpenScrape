import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { LeboncoinClient } from './utils/leboncoinClient.js';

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

// Empty input still runs a useful demo: one prefilled keyword, 10 results.
const input = (await Actor.getInput<ActorInput>()) ?? {
    enableListingSearch: true,
    searchKeywords: ['carhartt'],
    searchMaxResults: 10,
};

const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: 'US',
    },
);

// Each pool slot pins one sticky session for the whole run; the client
// keeps those sessions warm and replaces only the ones that fail.
const client = new LeboncoinClient({
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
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

// Ready-to-paste watchlist for the next Price History run: every ad row
// becomes a {"adId", "lastPrice"} entry. Store copy lives in the default
// key-value store under 'WATCHLIST'.
await Actor.setValue('WATCHLIST', summary.watchlist);

const output = { ...summary, watchlistCount: summary.watchlist.length };
await Actor.setValue('OUTPUT', output);

const suffix = summary.paywall?.blocked
    ? ' (free-tier blocked)'
    : summary.paywall?.limited
      ? ' (free-tier cap applied)'
      : summary.spendingLimitReached
        ? ' (spending limit reached)'
        : '';
log.info(`Done. ${summary.totalPushed} record(s) exported${suffix}. Watchlist export: ${summary.watchlist.length} entr(ies) in WATCHLIST.`);

if (summary.paywall?.blocked) {
    await Actor.exit('This Actor requires a paid Apify plan. Upgrade your plan to access live Leboncoin data.');
} else if (summary.paywall?.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited French classifieds data exports.');
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
