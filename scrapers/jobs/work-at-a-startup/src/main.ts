import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { WorkAtAStartupClient } from './utils/workAtAStartupClient.js';
import { buildProxyUrl, nextSessionId, readProxyEnv } from './utils/proxy.js';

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
        enableJobs: true,
        jobKeywords: ['AI engineer'],
        jobRoles: ['all'],
        feedMaxJobs: 10,
        feedRemoteOnly: false,
        enableCompanies: false,
        companyKeywords: [],
        feedMaxCompanies: 10,
        enableLeadDetails: false,
    } satisfies ActorInput);

const proxyInput = {
    ...rawInput.proxyConfiguration,
    useApifyProxy: rawInput.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups?.length
        ? rawInput.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
};

let proxyConfiguration: Awaited<ReturnType<typeof Actor.createProxyConfiguration>> | null = null;
try {
    proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);
} catch {
    proxyConfiguration = null;
}

// Owner-configured fallback proxy (local runs / non-proxy environments).
const envProxy = readProxyEnv();

const client = new WorkAtAStartupClient({
    getProxyUrl: async () => {
        try {
            const url = await proxyConfiguration?.newUrl();
            if (url) return url;
        } catch {
            /* fall through to env proxy / direct */
        }
        if (envProxy) return buildProxyUrl(envProxy, { session: nextSessionId() });
        return undefined;
    },
    log: (message) => log.info(message),
});

const summary = await runActor(
    rawInput,
    client,
    /**
     * Stream one row + charge the configured event per write.
     * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.totalPushed} record(s).` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.paywall?.limited ? ' (free-tier cap applied)' : '') +
        (summary.paywall?.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall?.blocked) {
    log.warning('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.',
    );
} else if (summary.paywall?.limited) {
    await Actor.exit(
        `Free tier limit reached — results were capped at ${summary.paywall.freeTierMaxItems}. ` +
            `Upgrade to a paid Apify plan for full, unlimited data.`,
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
