import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { DatasetRecord, ProxyConfigurationInput, RunSummary } from './types.js';
import { ThomsonLocalClient } from './utils/thomsonlocalClient.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { buildRotatingProxyUrls, readProxyEnv } from './utils/proxy.js';
import { sendWebhook } from './utils/webhook.js';
import { createActorLogger } from './utils/actorLog.js';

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
        enableSearch: true,
        searchTasks: [
            { keyword: 'plumbers', location: 'Bristol', maxResults: 10 },
            { keyword: 'electricians', location: 'London', maxResults: 10 },
        ],
        maxResultsPerTask: 10,
        enableBusinessDetails: true,
    } satisfies Record<string, unknown>);

const proxyInput = (rawInput ?? {}) as {
    proxyConfiguration?: ProxyConfigurationInput;
    webhookUrl?: string;
    webhookFormat?: 'json' | 'slack';
};

// ── Connection ────────────────────────────────────────────────────────────────
// On the platform the actor uses the Apify residential proxy (United Kingdom by
// default for this UK directory), overridable from the input's Connection
// section. The DATAIMPULSE_*/PROXY_* environment variables are a LOCAL-DEV
// fallback only (see .env.example) and are never needed on the platform. No
// secrets are ever logged.
let getProxyUrl: () => Promise<string | undefined> = async () => undefined;

const apifyProxyConfiguration = await Actor.createProxyConfiguration({
    ...proxyInput.proxyConfiguration,
    useApifyProxy: proxyInput.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: proxyInput.proxyConfiguration?.apifyProxyGroups?.length
        ? proxyInput.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: proxyInput.proxyConfiguration?.apifyProxyCountry ?? 'GB',
}).catch(() => undefined);

if (apifyProxyConfiguration) {
    const country = (proxyInput.proxyConfiguration?.apifyProxyCountry ?? 'GB').toUpperCase();
    log.info(`Apify residential connection ready (country: ${country}).`);
    const newSession = (): string =>
        `tl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    getProxyUrl = async () => (await apifyProxyConfiguration.newUrl(newSession())) ?? undefined;
} else {
    // Local dev / no platform proxy: fall back to owner-managed env config.
    const envConfig = readProxyEnv();
    if (envConfig) {
        const urls = buildRotatingProxyUrls(envConfig);
        let index = 0;
        getProxyUrl = async () => {
            const url = urls[index % urls.length];
            index += 1;
            return url;
        };
        log.info('Connection ready (local configuration).');
    } else {
        log.warning('No connection configured — results may be limited.');
    }
}

const delayMs = Number((rawInput as Record<string, unknown>).delayBetweenRequestsMs ?? 800);

const client = new ThomsonLocalClient({
    getProxyUrl,
    delayBetweenRequestsMs: Number.isFinite(delayMs) ? delayMs : 800,
    log: (message) => log.info(message),
});

// Webhook config comes from input (webhookUrl / webhookFormat).
const webhookUrl = (proxyInput.webhookUrl ?? '').trim();
const webhookFormat = proxyInput.webhookFormat === 'slack' ? 'slack' : 'json';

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
    createActorLogger({
        info: (m) => log.info(m),
        warning: (m) => log.warning(m),
        error: (m) => log.error(m),
    }),
);

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.totalPushed} business(es).` +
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
