/**
 * Validate input, load state, run the monitor, persist state, summarize.
 */

import type { ApiClient } from './clients/apiClient.js';
import { redactUpstream } from './config/constants.js';
import { runMonitor } from './features/monitor.js';
import { normalizeInput } from './normalizeInput.js';
import { emptyState, type StateStore } from './state/monitorState.js';
import type {
    ActorInput,
    DatasetRecord,
    NormalizedInput,
    RunContext,
    RunLogger,
    RunSummary,
} from './types.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { applyFreeTierLimits, evaluatePaywall, UPGRADE_MESSAGE } from './utils/paywall.js';
import { createWebhookClient, type WebhookMeta } from './webhook/webhookClient.js';

export function validateInput(input: NormalizedInput): void {
    if (!input.queries.length) {
        throw new Error(
            'Nothing to watch. Provide at least one of: keywords, queries, or mentions.',
        );
    }
    if (input.webhookUrl) {
        let ok = false;
        try {
            const u = new URL(input.webhookUrl);
            ok = u.protocol === 'http:' || u.protocol === 'https:';
        } catch {
            ok = false;
        }
        if (!ok) {
            throw new Error('webhookUrl must be a valid http(s) URL.');
        }
    }
    if (input.retryMaxDelayMs < input.retryBaseDelayMs) {
        throw new Error('retryMaxDelayMs must be greater than or equal to retryBaseDelayMs.');
    }
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: ApiClient,
    stateStoreFactory: (stateKey: string) => StateStore,
    pushData: PushDataFn,
    log: RunLogger,
    webhookMeta: WebhookMeta = { runId: null, actorRunUrl: null },
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Free-tier paywall gate — runs right after input validation, before any
    // scraping, state loading, or pay-per-event charging. Mirrors the
    // spending-limit pattern: exit gracefully, never look like a bug.
    const paywall = evaluatePaywall();
    if (paywall.detected && paywall.isPaying) {
        log.info('Paying user — full output.');
    } else if (paywall.detected) {
        log.warning(paywall.message ?? UPGRADE_MESSAGE);
        if (paywall.blocked) {
            log.warning('No results exported for this run.');
            return {
                runMode: input.runMode,
                stateKey: input.useState ? input.stateKey : null,
                totalNew: 0,
                queryResults: [],
                upstreamRequestCount: 0,
                webhookConfigured: Boolean(input.webhookUrl),
                errors: [],
                spendingLimitReached: false,
                paywall,
            };
        }
        const capped = applyFreeTierLimits(input, paywall);
        if (capped.length > 0) {
            log.info(`Free-tier sample mode — caps applied: ${capped.join(', ')}.`);
        }
    }

    const modeLabel =
        input.runMode === 'incremental'
            ? `incremental (Monitor ID="${input.stateKey}")`
            : 'latest tweets (no saved state)';
    log.info(`Monitoring ${input.queries.length} query/queries — ${modeLabel}.`);

    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            const canContinue = await pushData(record);
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(
                    'User spending limit reached — stopping further collection to avoid unpaid work.',
                );
            }
            return canContinue;
        },
        log,
    };
    const errors: string[] = [];

    const stateStore = input.useState ? stateStoreFactory(input.stateKey) : null;
    const state = stateStore ? await stateStore.load() : emptyState();

    const webhook = input.webhookUrl
        ? createWebhookClient(
              input.webhookUrl,
              {
                  maxRetries: input.maxRetries,
                  baseDelayMs: input.retryBaseDelayMs,
                  maxDelayMs: input.retryMaxDelayMs,
              },
              webhookMeta,
          )
        : null;

    let outcome = { totalNew: 0, queryResults: [] as RunSummary['queryResults'] };
    try {
        outcome = await runMonitor(input, client, ctx, state, webhook);
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — monitor finished gracefully.');
        } else {
            const msg = redactUpstream(error instanceof Error ? error.message : String(error));
            errors.push(`monitor: ${msg}`);
            log.error(`Monitor run failed: ${msg}`);
        }
    }

    if (stateStore && input.useState) {
        try {
            await stateStore.save(state);
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            errors.push(`state_save: ${msg}`);
            log.error(`Failed to persist monitor state: ${msg}`);
        }
    }

    const webhookFailedTotal = outcome.queryResults.reduce((n, q) => n + q.webhookFailed, 0);
    if (webhookFailedTotal > 0) {
        errors.push(
            `webhook: ${webhookFailedTotal} tweet(s) could not be delivered (still saved to the dataset).`,
        );
    }

    return {
        runMode: input.runMode,
        stateKey: input.useState ? input.stateKey : null,
        totalNew: outcome.totalNew,
        queryResults: outcome.queryResults,
        upstreamRequestCount: client.upstreamRequestCount,
        webhookConfigured: Boolean(input.webhookUrl),
        errors,
        spendingLimitReached,
        paywall,
    };
}
