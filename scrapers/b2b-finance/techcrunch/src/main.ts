import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { normalizeInput } from './normalizeInput.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { parseProxyEndpointUrl } from './utils/proxy.js';
import { NewsClient } from './utils/newsClient.js';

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

const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableRecentlyFunded: true,
        recentlyFundedKeywords: [],
        maxRecentlyFunded: 10,
        enableStartupNews: false,
        startupNewsKeywords: [],
        maxStartupNews: 10,
        enableSearch: false,
        keywords: [],
        maxSearch: 10,
        enableBackedBy: false,
        investors: [],
        backedByKeywords: [],
        maxBackedBy: 10,
        enableCompanyResearch: false,
        companies: [],
        companyResearchKeywords: [],
        maxCompanyResearch: 10,
        enableLeadDetails: true,
        maxAgeDays: 30,
    } satisfies ActorInput);

const input = normalizeInput(rawInput);

const proxyInput = {
    ...rawInput.proxyConfiguration,
    useApifyProxy: rawInput.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups?.length
        ? rawInput.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
};

const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

const client = new NewsClient({
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    log: (message) => log.info(message),
});

// Lead details reuse the same proxy endpoint the collection client uses. The
// real endpoint (host/port/credentials) is parsed from the SDK — never logged.
let proxyForLeadDetails: {
    host: string;
    port: number;
    username: string;
    password: string;
    country: string;
    poolSize: number;
} | null = null;
if (proxyConfiguration) {
    const proxyUrl = await proxyConfiguration.newUrl();
    const endpoint = proxyUrl ? parseProxyEndpointUrl(proxyUrl) : null;
    if (endpoint) {
        proxyForLeadDetails = {
            ...endpoint,
            country: (rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US').toLowerCase(),
            poolSize: 4,
        };
    }
}

const summary = await runActor(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
    proxyForLeadDetails,
);

await Actor.setValue('OUTPUT', summary);

const paywall = summary.paywall;
log.info(
    `Done. Exported ${summary.companiesExported} compan${summary.companiesExported === 1 ? 'y' : 'ies'} ` +
        `from ${summary.articlesRead} stories; ${summary.articlesSkipped} skipped.` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (paywall.limited ? ' (free-tier cap applied)' : '') +
        (paywall.blocked ? ' (free-tier blocked)' : ''),
);

if (paywall.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit('This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.');
} else if (paywall.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid plan for full, unlimited data.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
