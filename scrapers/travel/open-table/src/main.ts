import { Actor, log } from 'apify';
import { OpenTableClient, type ProxyUrlFactory } from './clients/opentableClient.js';
import { resolveGatewayLocale, type GatewayCountryCode } from './config/gatewayLocales.js';
import { InputValidationError, runActor } from './runner.js';
import type { ActorInput, DatasetRecord, RunSummary, WebhookFormat } from './types.js';
import { describeFailure } from './utils/actorLog.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { readProxyEnv } from './utils/proxy.js';
import { sendWebhook } from './utils/webhook.js';

await Actor.init();

// PPE: the monetization event name must match the one configured in Apify
// Console (default: `result`).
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
    enableSearch: true,
    searchTasks: [{ keyword: 'sushi', location: 'New York, NY', maxItems: 25 }],
};

const proxyInput = input.proxyConfiguration;
const useApifyProxy = proxyInput?.useApifyProxy !== false;
const apifyProxyGroups = proxyInput?.apifyProxyGroups?.length
    ? proxyInput.apifyProxyGroups
    : ['RESIDENTIAL'];

// Local dev may supply a proxy via env vars; on the platform we use the managed proxy.
const localProxyConfig = readProxyEnv();

let proxyUrlFactory: ProxyUrlFactory | undefined;
if (useApifyProxy) {
    // One country-targeted configuration per route, created lazily so a run that
    // never fetches (e.g. a blocked free run) does no extra work.
    type ProxyCfg = NonNullable<Awaited<ReturnType<typeof Actor.createProxyConfiguration>>>;
    const configByCountry = new Map<GatewayCountryCode, ProxyCfg>();

    proxyUrlFactory = async (country, sessionId) => {
        let configuration = configByCountry.get(country);
        if (!configuration) {
            configuration = await Actor.createProxyConfiguration({
                useApifyProxy: true,
                apifyProxyGroups,
                countryCode: resolveGatewayLocale(country).apifyProxyCountry,
            });
            if (configuration) configByCountry.set(country, configuration);
        }
        const url = configuration ? await configuration.newUrl(sessionId) : undefined;
        if (!url) throw new Error('Proxy URL unavailable.');
        return url;
    };
}

if (!proxyUrlFactory && !localProxyConfig) {
    log.warning('No proxy configured — enable proxy in the actor input for reliable results.');
}

const client = new OpenTableClient({
    proxyConfig: localProxyConfig,
    proxyUrlFactory,
    log: (message) => log.info(message),
});

const webhookUrl = (input.webhookUrl ?? '').trim();
const webhookFormat: WebhookFormat = input.webhookFormat === 'slack' ? 'slack' : 'json';
if (webhookUrl) {
    log.info(`Webhook enabled (${webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`);
}

let summary: RunSummary;
try {
    summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            const canContinue = await pushDataAndCharge(record);
            if (webhookUrl) await sendWebhook(record, webhookUrl, webhookFormat, (message) => log.warning(message));
            return canContinue;
        },
        {
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    );
} catch (error) {
    // Never forward a raw error — rebuild it into one fixed, safe sentence.
    const message = error instanceof InputValidationError ? error.message : describeFailure(error);
    log.error(message);
    await client.dispose();
    await Actor.fail(message);
    throw error;
}

await Actor.setValue('OUTPUT', summary);
// Release warm sessions and the background refresher so the run ends promptly.
await client.dispose();

log.info(
    `Done. Exported ${summary.totalRecords} record(s)` +
        (summary.paywall.limited ? ' (free-plan cap applied)' : '') +
        (summary.paywall.blocked ? ' (paid plan required)' : '') +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        '.',
);

if (summary.paywall.blocked) {
    log.warning('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade your Apify plan to get full, unlimited results.',
    );
} else if (summary.paywall.limited) {
    await Actor.exit(
        'Free plan limit reached — output was capped. Upgrade to a paid Apify plan for full, unlimited results.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
