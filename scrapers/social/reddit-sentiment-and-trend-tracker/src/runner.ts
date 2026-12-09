import { CursorStore, type CursorBackend } from './cursor.js';
import { runTracker } from './features/tracker.js';
import { normalizeInput, validateInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, RunContext, RunSummary } from './types.js';
import { detectSpikes, sendWebhook } from './webhook/spikeNotifier.js';
import type { RedditClient } from './utils/redditClient.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: RedditClient,
    pushData: PushDataFn,
    log: RunContext['log'],
    cursorBackend: CursorBackend,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    log.info(
        `Tracking ${input.terms.length} term(s) via ${input.mode} mode across ${input.subreddits.join(', ')} (interval=${input.interval})`,
    );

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

    const cursor = new CursorStore(cursorBackend, input.sinceId);
    await cursor.init();

    let mentionsEmitted = 0;
    try {
        const tracker = await runTracker(input, client, ctx, cursor);
        mentionsEmitted = tracker.mentionsEmitted;
        if (tracker.spendingLimitReached) spendingLimitReached = true;

        if (input.webhookUrl && input.spikeThreshold > 0 && !spendingLimitReached) {
            const alerts = detectSpikes(tracker.getBuckets(), input.spikeThreshold);
            if (alerts.length) {
                log.info(`Spike detected for ${alerts.length} term(s) — sending webhook`);
                try {
                    await sendWebhook(input.webhookUrl, input.webhookFormat, alerts);
                } catch {
                    log.error('Webhook delivery failed');
                }
            }
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — tracker finished gracefully.');
        } else {
            throw error;
        }
    } finally {
        try {
            await cursor.flush();
        } catch {
            log.warning('Could not persist incremental cursors.');
        }
    }

    return { spendingLimitReached, mentionsEmitted };
}
