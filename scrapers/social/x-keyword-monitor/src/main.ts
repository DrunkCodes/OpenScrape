import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { UPGRADE_MESSAGE } from './utils/paywall.js';
import { createApiClient } from './clients/apiClient.js';
import { runActor } from './runner.js';
import { createApifyStateStore } from './state/monitorState.js';
import type { ActorInput, DatasetRecord } from './types.js';
import type { WebhookMeta } from './webhook/webhookClient.js';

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

const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({ keywords: ['AI agents'] } satisfies ActorInput);

const client = createApiClient({
    maxRetries: rawInput.maxRetries ?? 5,
    baseDelayMs: rawInput.retryBaseDelayMs ?? 2_000,
    maxDelayMs: rawInput.retryMaxDelayMs ?? 30_000,
});

const env = Actor.getEnv();
const webhookMeta: WebhookMeta = {
    runId: env.actorRunId ?? null,
    actorRunUrl: env.actorRunId ? `https://console.apify.com/view/runs/${env.actorRunId}` : null,
};

const summary = await runActor(
    rawInput,
    client,
    (stateKey) => createApifyStateStore(stateKey),
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
    webhookMeta,
);

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. ${summary.totalNew} new tweet(s) across ${summary.queryResults.length} query/queries.` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.paywall?.blocked ? ' (free-tier blocked — no results exported)' : ''),
);

if (summary.paywall?.blocked) {
    await Actor.exit(UPGRADE_MESSAGE);
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
