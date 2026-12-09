import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { SeekClient } from './utils/seekClient.js';
import { resolveSeekSite } from './utils/url.js';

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
    enableJobSearch: true,
    jobKeywords: ['software engineer'],
    jobLocation: 'Sydney NSW 2000',
    jobsPerQuery: 25,
    fetchJobDetails: true,
    country: 'au',
};

const country = (input.country ?? 'au').trim().toLowerCase() || 'au';
const site = resolveSeekSite(country);

const proxyInput = {
    ...input.proxyConfiguration,
    useApifyProxy: input.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: input.proxyConfiguration?.apifyProxyGroups?.length
        ? input.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: input.proxyConfiguration?.apifyProxyCountry ?? site.proxyCountry,
};

const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

const client = new SeekClient({
    site,
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    log: (message) => log.info(message),
});

await runActor(
    input,
    client,
    async (record: DatasetRecord) => { await pushDataAndCharge(record); },
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

await Actor.exit();