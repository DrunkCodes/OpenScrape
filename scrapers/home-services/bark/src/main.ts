import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { BarkClient } from './utils/barkClient.js';
import {
    buildFreshProxyUrl,
    buildRotatingProxyUrls,
    buildRotatingProxyUrl,
    createApifyProxyPool,
    describeProxyRouting,
    readProxyEnv,
} from './utils/proxy.js';
import { pushDataAndCharge } from './utils/ppeCharge.js';

await Actor.init();

// PPE: monetization event name must match Apify Console (default: `result`).
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (Actor.getChargingManager().getPricingInfo().isPayPerEvent) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || 'result'}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableSearch: true,
        searchTasks: [{ category: 'Accountants', location: 'New York, NY', maxResults: 10 }],
    } satisfies ActorInput);

// ── Proxy: owner-configured residential pool from env vars when present,
// otherwise the Apify proxy configured in the input UI. ──
const envProxy = readProxyEnv();
let getProxyUrl: () => string | undefined;
let freshProxyUrl: () => string | undefined;
let rotatingProxyUrl: () => string | undefined;

if (envProxy) {
    log.info(describeProxyRouting(envProxy));
    const pool = buildRotatingProxyUrls(envProxy);
    let poolIndex = 0;
    getProxyUrl = () => pool[poolIndex++ % pool.length];
    freshProxyUrl = () => buildFreshProxyUrl(envProxy);
    rotatingProxyUrl = () => buildRotatingProxyUrl(envProxy);
} else {
    // Apify proxy: newUrl() is async, but the client expects sync getters —
    // pre-resolve a pool of session URLs before the run starts.
    const proxyConfiguration = await Actor.createProxyConfiguration({
        ...rawInput.proxyConfiguration,
        useApifyProxy: rawInput.proxyConfiguration?.useApifyProxy !== false,
        apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups?.length
            ? rawInput.proxyConfiguration.apifyProxyGroups
            : ['RESIDENTIAL'],
        apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
    });
    if (!proxyConfiguration) {
        log.warning('Proxy configuration unavailable — running without proxy.');
    }
    const pool = createApifyProxyPool(
        (sessionId?: string) =>
            proxyConfiguration ? (proxyConfiguration.newUrl(sessionId) as Promise<string>) : Promise.resolve(undefined as unknown as string),
    );
    await pool.ready();
    if (!pool.hasProxy()) {
        log.warning('No proxy identity available for this account — running without one. Results may be limited.');
    }
    getProxyUrl = pool.getProxyUrl;
    freshProxyUrl = pool.freshProxyUrl;
    rotatingProxyUrl = pool.rotatingProxyUrl;
}

// Owner switch: `SITE_PROXY_MODE=proxy` routes third-party business sites
// through the paid pool too (default: cheapest first, paid identity as rescue).
const siteProxyMode = process.env.SITE_PROXY_MODE?.trim().toLowerCase();

const client = new BarkClient({
    getProxyUrl: () => getProxyUrl(),
    freshProxyUrl,
    rotatingProxyUrl,
    // Third-party business sites do not need a premium identity: they are not
    // the protected source, so the cheap route keeps their bytes off the paid
    // pool unless one genuinely refuses it.
    siteProxyUrl: siteProxyMode === 'proxy' ? () => rotatingProxyUrl() : () => undefined,
    delayBetweenRequestsMs: 800,
    poolSize: 3,
    log: (message) => log.info(message),
});

// Warm every session in parallel before the run so the first search does not
// pay serial handshake costs (biggest single win for short demo runs).
await client.warmUp('us');

const summary = await runActor(
    rawInput,
    client,
    /**
     * Stream one row to the dataset as soon as it is collected and charge the
     * PPE event — incrementally, so RAM stays light during long scrapes.
     */
    async (record: DatasetRecord) => {
        const canContinue = await pushDataAndCharge(record);
        return canContinue;
    },
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

await Actor.setValue('OUTPUT', summary);

// Owner-only cost diagnostic (set TRAFFIC_REPORT=1 in the Actor's environment).
if (process.env.TRAFFIC_REPORT === '1') {
    log.info(client.formatTrafficReport());
}

const flags = [
    summary.spendingLimitReached ? 'spending limit reached' : '',
    summary.paywall?.limited ? 'free-tier cap applied' : '',
    summary.paywall?.blocked ? 'free-tier blocked' : '',
    summary.errors.length ? `${summary.errors.length} error(s)` : '',
]
    .filter(Boolean)
    .join('; ');

log.info(
    `Done. Exported ${summary.totalPushed} record(s) in ${(summary.durationMs / 1000).toFixed(1)}s` +
        (flags ? ` (${flags}).` : '.'),
);

if (summary.paywall?.blocked) {
    log.info('Upgrade to a paid Apify plan to get full, unlimited data.');
    await Actor.exit('This Actor requires a paid Apify plan. Free accounts cannot export results — upgrade to run it.');
} else if (summary.paywall?.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid plan for unlimited exports.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
