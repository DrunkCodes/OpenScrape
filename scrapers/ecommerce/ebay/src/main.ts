import { Actor, log } from 'apify';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { EbayHttpClient } from './utils/httpClient.js';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';

await Actor.init();

const input = (await Actor.getInput<ActorInput>()) ?? {
    enableProductSearch: true,
    searchKeywords: ['wireless mouse'],
    searchMaxResultsPerKeyword: 5,
    country: 'US',
};

const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: input.country ?? input.searchCountry ?? 'US',
    },
);

// PPE: monetization event name must match Apify Console (default: `result`).
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (Actor.getChargingManager().getPricingInfo().isPayPerEvent) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.EBAY_PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

log.info('Using pure-HTTP eBay client (got-scraping) — no browser');

const client = new EbayHttpClient({
    proxyConfiguration: proxyConfiguration ?? undefined,
    poolSize: Number.parseInt(process.env.HTTP_POOL_SIZE ?? '4', 10) || 4,
    log: (msg) => log.info(msg),
});

const result = await runActor(
    input,
    client,
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

if (result.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
