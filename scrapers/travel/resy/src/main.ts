import { Actor, log } from 'apify';
import { ContactClient } from './clients/contactClient.js';
import { ResyClient, type ProxyUrlFactory } from './clients/resyClient.js';
import { ENRICHMENT } from './config/constants.js';
import { ContactEnricher, readEnrichmentOptions } from './features/contactEnrichment.js';
import { InputValidationError, runActor } from './runner.js';
import type { ActorInput, DatasetRecord, RunLogger, RunSummary, WebhookFormat } from './types.js';
import { LogMessages, describeFailure } from './utils/actorLog.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { createProxyResolver, readProxyEnv } from './utils/proxy.js';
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
    searchTasks: [{ keyword: 'sushi', location: 'New York, NY', maxItems: 10 }],
};

const proxyInput = input.proxyConfiguration;
const useApifyProxy = proxyInput?.useApifyProxy !== false;
const apifyProxyGroups = proxyInput?.apifyProxyGroups?.length
    ? proxyInput.apifyProxyGroups
    : ['RESIDENTIAL'];
const apifyProxyCountry = (proxyInput?.apifyProxyCountry ?? 'US').toUpperCase();

// Local dev may supply a proxy via env vars; on the platform we use the managed proxy.
const localProxyConfig = readProxyEnv();

let proxyUrlFactory: ProxyUrlFactory | undefined;
if (useApifyProxy) {
    type ProxyCfg = NonNullable<Awaited<ReturnType<typeof Actor.createProxyConfiguration>>>;
    let configuration: ProxyCfg | undefined;

    // Created lazily so a run that never fetches (for example a blocked free run)
    // does no extra work.
    proxyUrlFactory = async (sessionId) => {
        if (!configuration) {
            configuration = await Actor.createProxyConfiguration({
                useApifyProxy: true,
                apifyProxyGroups,
                countryCode: apifyProxyCountry,
            });
        }
        const url = configuration ? await configuration.newUrl(sessionId) : undefined;
        if (!url) throw new Error('Proxy URL unavailable.');
        return url;
    };
}

if (!proxyUrlFactory && !localProxyConfig) {
    log.warning('No proxy configured — enable proxy in the actor input for reliable results.');
}

const proxyCountry = localProxyConfig?.country ?? apifyProxyCountry.toLowerCase();

const client = new ResyClient({
    proxyUrlFactory,
    localProxyConfig,
    proxyCountry,
});

const runLog: RunLogger = {
    info: (message) => log.info(message),
    warning: (message) => log.warning(message),
    error: (message) => log.error(message),
};

// Optional contact enrichment. Its own client so a venue's website and contact
// details are resolved independently of the venue data itself.
const contactClient = new ContactClient({
    getProxyUrl: createProxyResolver({ proxyUrlFactory, localProxyConfig, proxyCountry }),
    maxAttempts: ENRICHMENT.maxAttempts,
});
const enricher =
    input.enableContactEnrichment === true
        ? new ContactEnricher(contactClient, runLog, readEnrichmentOptions())
        : null;

const webhookUrl = (input.webhookUrl ?? '').trim();
const webhookFormat: WebhookFormat = input.webhookFormat === 'slack' ? 'slack' : 'json';
if (webhookUrl) log.info(LogMessages.webhookEnabled);

log.info(LogMessages.init);

let summary: RunSummary;
try {
    summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            const canContinue = await pushDataAndCharge(record);
            if (webhookUrl) {
                await sendWebhook(record, webhookUrl, webhookFormat, (message) => log.warning(message));
            }
            return canContinue;
        },
        runLog,
        enricher,
    );
} catch (error) {
    // Never forward a raw error — rebuild it into one fixed, safe sentence.
    const message = error instanceof InputValidationError ? error.message : describeFailure(error);
    log.error(message);
    await Actor.fail(message);
    throw error;
}

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.totalRecords} record(s)` +
        (summary.enrichment.enabled ? ` (${summary.enrichment.withEmail} with an email)` : '') +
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
    log.warning(
        `Free plan — output was limited to ${summary.paywall.freeTierMaxItems ?? 2} result(s). ` +
            'Upgrade to a paid Apify plan for full, unlimited results.',
    );
    await Actor.exit(
        'Free plan limit reached — only a small sample was exported. Upgrade to a paid Apify plan for full, unlimited results.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimit);
} else {
    await Actor.exit();
}
