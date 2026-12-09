import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { DatasetRecord, ProxyConfigurationInput, RunSummary } from './types.js';
import { AngiClient } from './utils/angiClient.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { buildRotatingProxyUrls, readProxyEnv } from './utils/proxy.js';
import { sendWebhook } from './utils/webhook.js';

await Actor.init();

// PPE: the monetization event name must match Apify Console (default: `result`).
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
    (await Actor.getInput<Record<string, unknown>>()) ??
    ({
        enableProSearch: true,
        searchTasks: [{ category: 'roofing', location: 'Austin, TX', maxResults: 10 }],
        enableProfileDetails: false,
        enableLeadDetails: true,
        maxItems: 10,
    } satisfies Record<string, unknown>);

const options = (rawInput ?? {}) as {
    proxyConfiguration?: ProxyConfigurationInput;
    webhookUrl?: string;
    webhookFormat?: 'json' | 'slack';
};

// ── Connection ────────────────────────────────────────────────────────────────
// On the Apify platform the actor uses Apify RESIDENTIAL proxy (US) by default,
// overridable from the input's Connection section. The PROXY_* environment
// variables are a LOCAL-DEV fallback only (see .env.example) and are never
// needed on the platform. No credentials are ever logged.
const DEFAULT_POOL_SIZE = 8;
let getProxyUrl: () => Promise<string | undefined> = async () => undefined;

// The platform hands every run a token/password, so its store is authoritative
// when those are present. Without them (a plain local run) the owner-managed
// configuration is used instead, and never both at once.
const hasPlatformCredentials = Boolean(process.env.APIFY_PROXY_PASSWORD || process.env.APIFY_TOKEN);
const envConfig = readProxyEnv();

const useEnvPool = (): boolean => {
    if (!envConfig) return false;
    const urls = buildRotatingProxyUrls(envConfig);
    let index = 0;
    getProxyUrl = async () => {
        const url = urls[index % urls.length];
        index += 1;
        return url;
    };
    log.info('Connection ready (local configuration).');
    return true;
};

if (!hasPlatformCredentials && useEnvPool()) {
    // Local run with the owner's configuration — nothing else to do.
} else {
    const apifyProxyConfiguration = await Actor.createProxyConfiguration({
        ...options.proxyConfiguration,
        useApifyProxy: options.proxyConfiguration?.useApifyProxy !== false,
        apifyProxyGroups: options.proxyConfiguration?.apifyProxyGroups?.length
            ? options.proxyConfiguration.apifyProxyGroups
            : ['RESIDENTIAL'],
        apifyProxyCountry: options.proxyConfiguration?.apifyProxyCountry ?? 'US',
    }).catch(() => undefined);

    // One fresh sticky session per pool slot — a slot keeps its exit for its
    // lifetime so its session state stays paired.
    const newSession = (): string => `angi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

    if (apifyProxyConfiguration) {
        const country = (options.proxyConfiguration?.apifyProxyCountry ?? 'US').toUpperCase();
        log.info(`Residential connection ready (country: ${country}).`);
        getProxyUrl = async () => (await apifyProxyConfiguration.newUrl(newSession())) ?? undefined;
    } else if (!useEnvPool()) {
        log.warning('No connection configured — results may be limited.');
    }
}

const client = new AngiClient({
    getProxyUrl,
    freshProxyUrl: getProxyUrl,
    poolSize: DEFAULT_POOL_SIZE,
    delayBetweenRequestsMs: 250,
    log: (message) => log.info(message),
});

const webhookUrl = (options.webhookUrl ?? '').trim();
const webhookFormat = options.webhookFormat === 'slack' ? 'slack' : 'json';

const summary: RunSummary = await runActor(
    rawInput,
    client,
    /**
     * Stream one row + charge the PPE event per item.
     * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event#respect-user-spending-limits
     */
    async (record: DatasetRecord) => {
        const canContinue = await pushDataAndCharge(record);
        if (canContinue && webhookUrl) {
            await sendWebhook(record, webhookUrl, webhookFormat, (message) => log.warning(message));
        }
        return canContinue;
    },
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.totalPushed} record(s) — ${summary.totalPros} business(es), ${summary.totalReviews} review(s).` +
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
