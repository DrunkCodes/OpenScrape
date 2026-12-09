import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { createApiClient } from './clients/apiClient.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';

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
    ({
        usernames: ['nasa'],
        relationships: ['followers', 'following'],
    } satisfies ActorInput);

const client = createApiClient({
    maxRetries: rawInput.maxRetries ?? 5,
    baseDelayMs: rawInput.retryBaseDelayMs ?? 2_000,
    maxDelayMs: rawInput.retryMaxDelayMs ?? 30_000,
});

const summary = await runActor(
    rawInput,
    client,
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
);

await Actor.setValue('OUTPUT', summary);

const exported = Object.values(summary.recordCounts).reduce((a, b) => a + b, 0);
log.info(
    `Done. Exported ${exported} user(s); ${summary.unavailableCount} unavailable; ` +
        `${summary.upstreamRequestCount} upstream request(s).` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.paywall?.limited ? ' (free-tier cap applied)' : '') +
        (summary.paywall?.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall?.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit('This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.');
} else if (summary.paywall?.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid plan for unlimited exports.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
