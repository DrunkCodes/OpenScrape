import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput } from './types.js';
import { HttpClient } from './utils/httpClient.js';
import { pushDataAndCharge } from './utils/ppeCharge.js';
import { describeProxyRouting } from './utils/proxy.js';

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
        enableKeywordSearch: true,
        keywords: 'wireless earbuds',
        country: 'US',
    } satisfies ActorInput);

const input = normalizeInput(rawInput);

// Proxy: the platform default is Apify residential proxy (ready-made session
// URLs from the SDK). A custom gateway (owner env vars) is supported for
// local-style deployments. Credentials never appear in logs, output, or errors.
let proxyConfig: { login: string; password: string; host: string; port: number } | null = null;
let getProxyUrl: ((sessionId?: string) => Promise<string | undefined>) | undefined;

const useApifyProxy = rawInput.proxyConfiguration?.useApifyProxy !== false;
if (useApifyProxy) {
    const proxyConfiguration = await Actor.createProxyConfiguration({
        ...rawInput.proxyConfiguration,
        apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups ?? ['RESIDENTIAL'],
        apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
    });
    if (proxyConfiguration) {
        // newUrl() returns complete URLs with the service's own session syntax —
        // pass them through untouched so credentials stay valid.
        getProxyUrl = async (sessionId?: string) =>
            (await proxyConfiguration.newUrl(sessionId ?? String(Math.floor(Math.random() * 1_000_000_000)))) ?? undefined;
        log.info(describeProxyRouting((rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US').toLowerCase()));
    }
} else {
    const host = process.env.PROXY_HOST?.trim();
    const port = Number.parseInt(process.env.PROXY_PORT ?? '', 10);
    const username = process.env.PROXY_USERNAME?.trim() ?? '';
    const password = process.env.PROXY_PASSWORD?.trim() ?? '';
    if (host && port) {
        proxyConfig = { host, port, login: username, password };
        log.info(describeProxyRouting(process.env.PROXY_COUNTRY ?? input.country));
    }
}

const client = new HttpClient({
    proxy: proxyConfig,
    getProxyUrl,
    proxyCountry: process.env.PROXY_COUNTRY?.trim().toLowerCase() || input.country.toLowerCase(),
    timeoutMs: 30_000,
    maxRetries: input.retries,
    log: (message) => log.info(message),
});

const summary = await runActor(
    input,
    client,
    /**
     * Stream one dataset row + charge the PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record) => pushDataAndCharge(record),
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.sellersExported} seller(s); ${summary.sellersWithEmail} with email; ` +
        `${summary.sellersWithPhone} with phone.` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.paywall.limited ? ' (free-tier cap applied)' : '') +
        (summary.paywall.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit('This actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.');
} else if (summary.paywall.limited) {
    await Actor.exit('Free plan limit reached — results were capped at the free tier sample. Upgrade to a paid Apify plan for full, unlimited exports.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
