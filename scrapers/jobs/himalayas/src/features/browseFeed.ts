/**
 * Browse feed feature: walk the full remote-jobs feed with cursor
 * pagination. Each record streams to the dataset as it is finalized.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { HimalayasClient, HimalayasApiJob } from '../utils/himalayasClient.js';
import { enrichRecordWithDetails, mapApiJobToRecord } from '../utils/himalayasMappers.js';
import { sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

/** Safety cap on feed pages per run. */
const MAX_FEED_PAGES = 250;

export async function runBrowseFeed(
    input: NormalizedInput,
    client: HimalayasClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    let collected = 0;
    let position = 0;
    let cursor: string | undefined;
    let pages = 0;

    while (pages < MAX_FEED_PAGES && collected < input.feedMaxJobs && state.canContinue()) {
        let data;
        try {
            data = await client.browseFeed({ limit: 20, cursor });
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`Feed page unavailable: ${safeErrorMessage(error)}`);
            break;
        }

        const jobs: HimalayasApiJob[] = Array.isArray(data.jobs) ? data.jobs : [];
        if (!jobs.length) break;

        for (const raw of jobs) {
            if (collected >= input.feedMaxJobs) break;
            if (!state.canContinue()) return;
            position += 1;
            const record = mapApiJobToRecord(raw, {
                featureType: 'browse_feed',
                source: 'himalayas_feed',
                position,
            });
            if (input.fetchFullDetails) enrichRecordWithDetails(record, raw);
            const dedupeKey = `job:${record.jobId || record.jobUrl}`;
            if (state.isDuplicate(dedupeKey)) continue;
            const cont = await ctx.pushData(record, dedupeKey);
            collected += 1;
            if (!cont) return;
        }

        ctx.log.info(`Feed — ${collected} collected (page ${pages + 1})`);

        pages += 1;
        cursor = typeof data.nextCursor === 'string' && data.nextCursor ? data.nextCursor : undefined;
        if (!cursor) break;
        await sleep(500 + Math.floor(Math.random() * 500));
    }
}
