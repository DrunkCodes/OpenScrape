import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, RunSummary } from './types.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { buildProxyUrl, describeProxyRouting, newSessionToken, readProxyEnv } from './utils/proxy.js';
import { ThumbtackClient } from './utils/thumbtackClient.js';
import { sendWebhook } from './utils/webhook.js';
import { isValidationError } from './utils/validationError.js';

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

const input =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableProSearch: true,
        enableLeadDetails: true,
        searchTasks: [{ category: 'handyman', location: 'Austin, TX', maxResults: 10 }],
        maxResultsPerTask: 10,
        maxItems: 10,
    } satisfies ActorInput);

// ── Connection ────────────────────────────────────────────────────────────────
// On the Apify platform the actor uses Apify RESIDENTIAL (US) by default,
// overridable from the input's Connection section. The PROXY_* / DATAIMPULSE_*
// environment variables are a LOCAL-DEV fallback only (see .env.example) and are
// never needed on the platform. No credentials are ever logged.
const country = (input.proxyConfiguration?.apifyProxyCountry ?? 'US').toUpperCase();
const poolSize = Math.max(1, Math.min(Number(process.env.PROXY_POOL_SIZE ?? 6) || 6, 12));

const apifyProxyConfiguration = await Actor.createProxyConfiguration({
    ...input.proxyConfiguration,
    useApifyProxy: input.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: input.proxyConfiguration?.apifyProxyGroups?.length
        ? input.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: input.proxyConfiguration?.apifyProxyCountry ?? 'US',
}).catch(() => undefined);

let newProxyUrl: (sessionId: string) => Promise<string | undefined>;

if (apifyProxyConfiguration) {
    log.info(`Residential connection ready (region: ${country}).`);
    // One sticky session per pool slot: a slot keeps its exit while it lives,
    // so a warm session stays usable instead of being replaced on every item.
    newProxyUrl = async (sessionId: string) =>
        (await apifyProxyConfiguration.newUrl(sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 20))) ?? undefined;
} else {
    const envConfig = readProxyEnv();
    if (envConfig) {
        envConfig.country = country === 'UK' ? 'gb' : country.toLowerCase();
        envConfig.poolSize = poolSize;
        // One session per slot, and a brand-new one whenever a slot is replaced.
        newProxyUrl = async () => buildProxyUrl(envConfig, newSessionToken());
        log.info(describeProxyRouting(envConfig));
    } else {
        log.warning('No connection configured — results may be limited.');
        newProxyUrl = async () => undefined;
    }
}

const client = new ThumbtackClient({
    newProxyUrl,
    poolSize,
    log: {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
});

// Webhook config comes from input (set in webhookUrl / webhookFormat).
const webhookUrl = (input.webhookUrl ?? '').trim();
const webhookFormat = input.webhookFormat === 'slack' ? 'slack' : 'json';

let summary: RunSummary;
try {
    summary = await runActor(
        input as unknown as Record<string, unknown>,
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
} catch (error) {
    // Input errors are written for the user — show them and exit cleanly.
    if (isValidationError(error)) {
        log.error(error.message);
        await Actor.exit(error.message, { exitCode: 1 });
    }
    throw error;
}

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.totalPushed} record(s).` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.paywall.limited ? ' (free-tier cap applied)' : '') +
        (summary.paywall.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Upgrade your plan to access live Thumbtack service-pro data.',
    );
} else if (summary.paywall.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited lead exports.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
