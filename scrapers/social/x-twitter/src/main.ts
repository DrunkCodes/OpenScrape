import { Actor, log } from 'apify';
import { createApiClient } from './clients/apiClient.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { pushDataAndCharge, DEFAULT_PPE_EVENT_NAME, isPayPerEventRun } from './utils/ppeCharge.js';

await Actor.init();

const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableSearch: true,
        searchTerms: ['AI agents'],
    } satisfies ActorInput);

const input = rawInput;
const client = createApiClient({
    maxRetries: input.maxRetries ?? 5,
    baseDelayMs: input.retryBaseDelayMs ?? 2_000,
    maxDelayMs: input.retryMaxDelayMs ?? 30_000,
});

// PPE: monetization events must be defined in Apify Console with matching names.
// Default event charged per dataset row: `result` (override with X_PPE_EVENT_NAME).
try {
    if (isPayPerEventRun()) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.X_PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

const recordCounts: Record<string, number> = {};

const summary = await runActor(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => {
        const canContinue = await pushDataAndCharge(record);
        const ft =
            record && typeof record === 'object' && 'featureType' in record
                ? String((record as { featureType: string }).featureType)
                : 'unknown';
        recordCounts[ft] = (recordCounts[ft] ?? 0) + 1;
        return canContinue;
    },
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

await Actor.setValue('OUTPUT', {
    ...summary,
    recordCounts: { ...summary.recordCounts, ...recordCounts },
});

if (summary.paywall.blocked) {
    log.warning('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade your plan and run again.',
    );
} else if (summary.paywall.limited) {
    await Actor.exit('Free-tier sample limit reached — upgrade to a paid Apify plan for the full output.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
