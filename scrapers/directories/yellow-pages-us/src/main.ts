import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { safeErrorMessage } from './utils/safeLog.js';
import { YellowPagesClient } from './utils/yellowpagesClient.js';
import {
    buildFreshProxyUrl,
    buildRotatingProxyUrl,
    buildRotatingProxyUrls,
    createApifyProxyPool,
    describeProxyRouting,
    readProxyEnv,
} from './utils/proxy.js';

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
    // Demo-friendly defaults: click Start and get live results in seconds.
    enableBusinessSearch: true,
    searchTerms: ['plumber', 'roofing contractor'],
    searchLocations: ['New York, NY'],
    searchMaxResults: 10,
};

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
        ...input.proxyConfiguration,
        useApifyProxy: input.proxyConfiguration?.useApifyProxy !== false,
        apifyProxyGroups: (input.proxyConfiguration?.apifyProxyGroups as string[] | undefined)?.length
            ? (input.proxyConfiguration?.apifyProxyGroups as string[])
            : ['RESIDENTIAL'],
        apifyProxyCountry: (input.proxyConfiguration?.apifyProxyCountry as string | undefined) ?? 'US',
    });
    if (!proxyConfiguration) {
        log.warning('Proxy configuration unavailable — running without proxy.');
    }
    const pool = createApifyProxyPool(
        (sessionId?: string) =>
            proxyConfiguration
                ? (proxyConfiguration.newUrl(sessionId) as Promise<string>)
                : Promise.resolve(undefined as unknown as string),
    );
    await pool.ready();
    if (!pool.hasProxy()) {
        log.warning('No proxy identity available for this account — running without one. Results may be limited.');
    }
    getProxyUrl = pool.getProxyUrl;
    freshProxyUrl = pool.freshProxyUrl;
    rotatingProxyUrl = pool.rotatingProxyUrl;
}

// Owner switch: `SITE_PROXY_MODE=proxy` routes third-party business websites
// through the paid pool too (default: cheapest first, paid identity as rescue).
const siteProxyMode = process.env.SITE_PROXY_MODE?.trim().toLowerCase();

const client = new YellowPagesClient({
    getProxyUrl,
    freshProxyUrl,
    rotatingProxyUrl,
    siteProxyUrl: siteProxyMode === 'proxy' ? () => rotatingProxyUrl() : () => undefined,
    log: (message) => log.info(message),
});

let summary: Awaited<ReturnType<typeof runActor>>;
try {
    summary = await runActor(
        input,
        client,
        /**
         * Stream one row to the dataset as soon as it is collected, charging the
         * PPE event per item. Returns false when the user's spending limit is hit.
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
} catch (error) {
    // Never surface a raw failure to the run log — funnel it through the sanitizer.
    const message = safeErrorMessage(error);
    log.error(message);
    await client.close().catch(() => undefined);
    await Actor.exit(message);
    throw error;
}
// Release the collection session before the process changes state.
await client.close().catch(() => undefined);

await Actor.setValue('OUTPUT', summary);

const suffix = summary.paywall?.blocked
    ? ' (free-tier blocked)'
    : summary.paywall?.limited
      ? ' (free-tier cap applied)'
      : summary.spendingLimitReached
        ? ' (spending limit reached)'
        : '';
log.info(`Done. ${summary.totalPushed} record(s) exported${suffix}.`);

if (summary.paywall?.blocked) {
    await Actor.exit('This Actor requires a paid Apify plan. Upgrade your plan to access live YellowPages business data.');
} else if (summary.paywall?.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited YellowPages business data exports.');
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
