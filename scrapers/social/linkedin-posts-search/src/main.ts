import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LinkedInClient } from './utils/linkedinClient.js';
import { SerpClient } from './utils/serp.js';

await Actor.init();

// PPE: monetization event name must match Apify Console (default: `result`).
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (Actor.getChargingManager().getPricingInfo().isPayPerEvent) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

const input = (await Actor.getInput<ActorInput>()) ?? {
    postSearchMode: 'keyword',
    postKeywords: ['AI regulation'],
    postLocation: 'United States',
    postDatePosted: 'any',
    postSort: 'relevance',
    postsPerQuery: 10,
    postsPerProfile: 10,
    includeComments: true,
    maxItems: 25,
    includeRaw: false,
};

const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: 'US',
    },
);

const getProxyUrl = async () => (await proxyConfiguration?.newUrl()) ?? undefined;

const client = new LinkedInClient({
    getProxyUrl,
    log: (message) => log.info(message),
});

const serp = new SerpClient({
    provider: input.serpProvider ?? 'native',
    apiKey: input.serpApiKey ?? process.env.SERPAPI_KEY,
    getProxyUrl,
    linkedInClient: client,
    log: (message) => log.info(message),
});

await runActor(
    input,
    client,
    serp,
    async (record: DatasetRecord) => { await pushDataAndCharge(record); },
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

await Actor.exit();