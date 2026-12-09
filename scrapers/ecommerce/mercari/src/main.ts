import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runScraper } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { MercariClient } from './utils/mercariClient.js';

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
    searchKeywords: ['carhartt detroit jacket', 'vintage 90s levis 501'],
    searchMaxResults: 10,
    searchSort: 'created_time',
    country: 'US',
};

const country = (input.country ?? 'US').toString().toUpperCase();

// Apify Residential proxy by default (US default, matching the selected region).
const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: country,
    },
);

const client = new MercariClient({
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    country: country === 'JP' ? 'JP' : 'US',
    log: (message) => log.info(message),
});

const result = await runScraper(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item — incremental, RAM stays flat.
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

await Actor.setValue('OUTPUT', result);

if (result.paywall?.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit('This Actor requires a paid Apify plan. Upgrade your plan to access live Mercari resale data.');
} else if (result.paywallLimited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited exports.');
} else if (result.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
