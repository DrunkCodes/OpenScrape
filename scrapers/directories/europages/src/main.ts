import { Actor, log } from 'apify';
import { InputError, runActor } from './runner.js';
import { DEMO_TASKS } from './normalizeInput.js';
import type { DatasetRecord, ProxyConfigurationInput, PushOutcome } from './types.js';
import { EuropagesClient } from './utils/europagesClient.js';
import { isPayPerEventRun, maxRunChargeUsd, resolvePpeEventName, saveRecord } from './utils/ppeCharge.js';
import { buildRotatingProxyUrls, readProxyEnv } from './utils/proxy.js';
import { sendWebhook } from './utils/webhook.js';
import { LogMessages } from './utils/actorLog.js';

await Actor.init();

// Monetization transparency: on a chargeable run the user sees, up front and
// in the log, which event is billed and what this run can cost at most.
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (isPayPerEventRun()) {
        const eventName = resolvePpeEventName();
        const cap = maxRunChargeUsd();
        log.info(
            `Chargeable run — ${eventName ? `event "${eventName}"` : 'standard dataset items'} billed once per result` +
                (cap != null ? ` — this run's maximum cost is $${cap.toFixed(2)}` : ''),
        );
    }
} catch {
    /* local / non-PPE */
}

// Empty input still runs a useful demo: two prefilled supplier searches, 10 each.
const rawInput =
    (await Actor.getInput<Record<string, unknown>>()) ??
    ({
        enableSearch: true,
        enableLeadDetails: true,
        searchTasks: DEMO_TASKS,
        maxResultsPerTask: 10,
    } satisfies Record<string, unknown>);

const proxyInput = (rawInput ?? {}) as {
    proxyConfiguration?: ProxyConfigurationInput;
    webhookUrl?: string;
    webhookFormat?: 'json' | 'slack';
};

// ── Connection ────────────────────────────────────────────────────────────────
// On the Apify platform the actor uses Apify RESIDENTIAL proxy by default,
// overridable from the input's Connection section. The connection environment
// variables are a LOCAL-DEV fallback only (see .env.example) and are never
// needed on the platform. No credentials are ever logged.
const apifyProxyConfiguration = await Actor.createProxyConfiguration({
    ...proxyInput.proxyConfiguration,
    useApifyProxy: proxyInput.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: proxyInput.proxyConfiguration?.apifyProxyGroups?.length
        ? proxyInput.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: proxyInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
}).catch(() => undefined);

let getProxyUrl: () => Promise<string | undefined> = async () => undefined;

if (apifyProxyConfiguration) {
    const country = (proxyInput.proxyConfiguration?.apifyProxyCountry ?? 'US').toUpperCase();
    log.info(`Apify residential connection ready (country: ${country}).`);
    // One fresh sticky session per call keeps the access path stable while
    // allowing graceful recovery on soft failures.
    const newSession = (): string =>
        `europages${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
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

// One session per call, plus a small pool so parallel profile lookups each ride
// their own connection instead of queueing behind one.
let laneIndex = 0;
const client = new EuropagesClient({
    getProxyUrl,
    getProxyUrlForLane: async () => {
        laneIndex += 1;
        return getProxyUrl();
    },
    log: (message) => log.info(message),
});

// Webhook config comes from input (set in webhookUrl / webhookFormat).
const webhookUrl = (proxyInput.webhookUrl ?? '').trim();
const webhookFormat = proxyInput.webhookFormat === 'slack' ? 'slack' : 'json';

const summary = await runActor(
    rawInput,
    client,
    /**
     * Stream one row (charging the configured event for it when the Actor is
     * monetized per event). Storage failures are retried and reported as what
     * they are — never as a spending limit.
     * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event#respect-user-spending-limits
     */
    async (record: DatasetRecord): Promise<PushOutcome> => {
        const outcome = await saveRecord(record);
        if (outcome.ok && webhookUrl) {
            await sendWebhook(record, webhookUrl, webhookFormat, (m) => log.warning(m));
        }
        return outcome;
    },
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
).catch(async (error: unknown) => {
    await client.dispose().catch(() => undefined);
    log.error(error instanceof InputError ? error.message : 'The run could not be completed. Please retry the run.');
    // Fails the run with a message the user can act on; never the raw error.
    await Actor.fail(
        error instanceof InputError ? error.message : 'The run could not be completed. Please retry the run.',
    );
    throw error;
});

await client.dispose().catch(() => undefined);
await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. Exported ${summary.totalPushed} record(s).` +
        (summary.spendingLimitReached ? ' (charge limit reached)' : '') +
        (summary.saveFailed ? ' (results could not be saved)' : '') +
        (summary.paywall.limited ? ' (free-tier cap applied)' : '') +
        (summary.paywall.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.',
    );
} else if (summary.saveFailed) {
    // Data could not be stored: the run is a failure, and says so.
    await Actor.fail(LogMessages.saveFailedExit(summary.errors[0] ?? 'unknown storage error'));
} else if (summary.paywall.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited data.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
