import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, RunSummary } from './types.js';
import { FindLawClient } from './utils/findlawClient.js';
import { buildProxyUrl, describeProxyRouting, nextSessionId, readProxyEnv } from './utils/proxy.js';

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
        enableSearchLawyers: true,
        searchPracticeAreas: ['personal injury'],
        searchStates: ['New York'],
    } satisfies ActorInput);

// Proxy from the input UI — Apify residential (US) by default.
const proxyInput = {
    ...rawInput.proxyConfiguration,
    useApifyProxy: rawInput.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups?.length
        ? rawInput.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
};

let proxyConfiguration: Awaited<ReturnType<typeof Actor.createProxyConfiguration>> | undefined;
const envProxy = readProxyEnv();

// Session pool size — tunable from the Console without a code change.
const proxyPoolSize = Math.max(2, Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8);

if (envProxy && !Actor.isAtHome()) {
    // Local run: use the env-configured exits directly (no platform proxy available).
    log.info(describeProxyRouting(envProxy));
    proxyConfiguration = undefined;
} else {
    try {
        proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);
    } catch {
        // No platform proxy available — fall back to env-configured exits.
        proxyConfiguration = undefined;
    }
}

// Fresh sticky exit per attempt — a blocked exit is never reused. A visit to a
// practice's own site names its session, so that visit keeps one exit.
// Pool sizing mirrors the reference actor; every parallel worker gets its own
// session instead of queueing behind a handful of them.
const client = new FindLawClient({
    getProxyUrl: async () => {
        if (proxyConfiguration) return (await proxyConfiguration.newUrl()) ?? undefined;
        return envProxy ? buildProxyUrl(envProxy, nextSessionId()) : undefined;
    },
    getProxyUrlForSession: async (sessionId: string) => {
        if (proxyConfiguration) {
            return (await proxyConfiguration.newUrl(sessionId)) ?? undefined;
        }
        return envProxy ? buildProxyUrl(envProxy, sessionId) : undefined;
    },
    poolSize: proxyPoolSize,
    delayBetweenRequestsMs: 1500,
    log: (message) => log.info(message),
});

const summary = await runActor(
    rawInput,
    client,
    /**
     * Stream one row + charge the PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

const fullSummary: RunSummary = {
    featuresEnabled: summary.featuresEnabled ?? [],
    totalPushed: summary.totalPushed,
    durationMs: summary.durationMs,
    errors: summary.errors,
    spendingLimitReached: summary.spendingLimitReached,
    paywall: summary.paywall,
};

await Actor.setValue('OUTPUT', fullSummary);

log.info(
    `Done. Exported ${fullSummary.totalPushed} record(s).` +
        (fullSummary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (fullSummary.paywall.limited ? ' (free-tier cap applied)' : '') +
        (fullSummary.paywall.blocked ? ' (free-tier blocked)' : ''),
);

if (fullSummary.paywall.blocked) {
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot export data — upgrade to a paid Apify plan to get full, unlimited data.',
    );
} else if (fullSummary.paywall.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited data.',
    );
} else if (fullSummary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
