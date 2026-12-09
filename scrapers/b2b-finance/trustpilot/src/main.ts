import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { DatasetRecord, ProxyConfigurationInput, RunSummary } from './types.js';
import { createActorLogger } from './utils/actorLog.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { buildRotatingProxyUrls, readProxyEnv } from './utils/proxy.js';
import { createStoreSessionCache } from './utils/sessionCache.js';
import { TrustpilotBrowser } from './utils/trustpilotBrowser.js';
import { TrustpilotClient } from './utils/trustpilotClient.js';
import { sendWebhook } from './utils/webhook.js';

await Actor.init();

// Pay-per-event: the monetization event name must match Apify Console
// (default: `result`).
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
    (await Actor.getInput<Record<string, unknown>>()) ??
    ({
        enableCompanySearch: true,
        searchTasks: [{ query: 'airbnb', maxResults: 10 }],
        searchMaxResults: 10,
        enableCompanyDetails: true,
    } satisfies Record<string, unknown>);

const extra = (rawInput ?? {}) as {
    proxyConfiguration?: ProxyConfigurationInput;
    webhookUrl?: string;
    webhookFormat?: 'json' | 'slack';
};

// ── Connection ────────────────────────────────────────────────────────────────
// On the platform the actor uses the Apify residential proxy (United States by
// default), overridable from the input's Connection section. The PROXY_*
// environment variables are a LOCAL-DEV fallback only (see .env.example) and are
// never needed on the platform. No secrets are ever logged.
const getProxyUrl = await createProxyRoute(extra.proxyConfiguration);

const browser = new TrustpilotBrowser({
    getProxyUrl,
    log: (message) => log.info(message),
});

// A named key-value store survives between runs, so only the first run ever
// pays the browser warm-up. A stale cookie is self-healing (see TrustpilotClient).
const sessionStore = await Actor.openKeyValueStore('trustpilot-session').catch(() => undefined);
const sessionCache = sessionStore ? createStoreSessionCache(sessionStore) : undefined;

const client = new TrustpilotClient({
    getProxyUrl,
    browser,
    log: (message) => log.info(message),
    sessionCache,
});

// Webhook config comes from input (webhookUrl / webhookFormat).
const webhookUrl = (extra.webhookUrl ?? '').trim();
const webhookFormat = extra.webhookFormat === 'slack' ? 'slack' : 'json';

const summary: RunSummary = await runActor(
    rawInput,
    client,
    /**
     * Stream one row + charge the pay-per-event per item.
     * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event#respect-user-spending-limits
     */
    async (record: DatasetRecord) => {
        const canContinue = await pushDataAndCharge(record);
        if (canContinue && webhookUrl) {
            await sendWebhook(record, webhookUrl, webhookFormat, (m) => log.warning(m));
        }
        return canContinue;
    },
    createActorLogger(),
);

await client.close();
await browser.close();

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.totalPushed} record(s) ` +
        `(${summary.companiesPushed} company, ${summary.reviewsPushed} review).` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.paywall.limited ? ' (free-tier cap applied)' : '') +
        (summary.paywall.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.',
    );
} else if (summary.paywall.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited data.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}

/**
 * Resolve the outbound route for the run. Returns a getter that yields the same
 * sticky session so a warm session stays valid across the whole run.
 */
async function createProxyRoute(
    proxyInput: ProxyConfigurationInput | undefined,
): Promise<() => Promise<string | undefined>> {
    const apifyProxyConfiguration = await Actor.createProxyConfiguration({
        ...proxyInput,
        useApifyProxy: proxyInput?.useApifyProxy !== false,
        apifyProxyGroups: proxyInput?.apifyProxyGroups?.length ? proxyInput.apifyProxyGroups : ['RESIDENTIAL'],
        apifyProxyCountry: proxyInput?.apifyProxyCountry ?? 'US',
    }).catch(() => undefined);

    if (apifyProxyConfiguration) {
        const country = (proxyInput?.apifyProxyCountry ?? 'US').toUpperCase();
        log.info(`Apify residential connection ready (country: ${country}).`);
        const sessionId = `tp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        return async () => (await apifyProxyConfiguration.newUrl(sessionId)) ?? undefined;
    }

    const envConfig = readProxyEnv();
    if (envConfig) {
        const [url] = buildRotatingProxyUrls({ ...envConfig, poolSize: 1 });
        log.info('Connection ready (local configuration).');
        return async () => url;
    }

    log.warning('No connection configured — results may be limited.');
    return async () => undefined;
}
