import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LinkedInClient } from './utils/linkedinClient.js';
import { SerpClient } from './utils/serp.js';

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
    enableJobs: true,
    jobKeywords: ['software engineer'],
    jobLocation: 'United States',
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
    companyDiscoveryViaJobs: input.companyDiscoveryViaJobs,
    log: (message) => log.info(message),
});

const summary = await runActor(
    input,
    client,
    serp,
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

try {
    await Actor.setValue('OUTPUT', summary);
} catch {
    /* best-effort */
}

if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
