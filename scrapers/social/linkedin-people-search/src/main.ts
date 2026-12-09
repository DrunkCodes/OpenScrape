import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord, ProxyConfigurationInput } from './types.js';
import { runActor } from './runner.js';
import { LinkedInClient } from './utils/linkedinClient.js';
import { SerpClient } from './utils/serp.js';
import { WebSearchClient } from './discovery/sources/webSearch.js';
import { sessionFromEnv } from './utils/session.js';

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

const DEFAULT_PROXY: ProxyConfigurationInput = {
    useApifyProxy: true,
    apifyProxyGroups: ['RESIDENTIAL'],
    apifyProxyCountry: 'US',
};

const input = (await Actor.getInput<ActorInput>()) ?? {
    searchMode: 'keyword',
    keywords: ['software engineer'],
    location: 'San Francisco Bay Area',
    title: 'Software Engineer',
    currentCompany: 'Google',
    pastCompany: 'Amazon',
    industry: 'Software Development',
    school: 'Stanford University',
    profilesPerQuery: 10,
    maxItems: 25,
    proxyConfiguration: DEFAULT_PROXY,
};

/** LinkedIn requires residential IPs — default to US residential on every Apify run. */
function resolveProxyInput(raw?: ProxyConfigurationInput): ProxyConfigurationInput {
    if (raw?.proxyUrls?.length) {
        return raw;
    }
    return {
        useApifyProxy: raw?.useApifyProxy !== false,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: raw?.apifyProxyCountry ?? 'US',
    };
}

const proxyInput = resolveProxyInput(input.proxyConfiguration);
const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

const getProxyUrl = async () => (await proxyConfiguration?.newUrl()) ?? undefined;

if (proxyInput.useApifyProxy && !proxyInput.proxyUrls?.length) {
    const country = proxyInput.apifyProxyCountry ?? 'US';
    log.info(`Connection: Apify residential proxy (${country})`);
} else if (proxyInput.proxyUrls?.length) {
    log.info('Connection: custom proxy list');
} else {
    log.warning('Connection: no proxy — LinkedIn results may be limited');
}

const client = new LinkedInClient({
    session: sessionFromEnv(),
    getProxyUrl,
    log: (message) => log.info(message),
});

const serp = new SerpClient({
    provider: input.serpProvider ?? 'native',
    apiKey: input.serpApiKey ?? process.env.SERPAPI_KEY,
    getProxyUrl,
    linkedInClient: client,
    location: input.location,
    log: (message) => log.info(message),
});

const webSearch = new WebSearchClient({ getProxyUrl });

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
    webSearch,
);

await Actor.exit();