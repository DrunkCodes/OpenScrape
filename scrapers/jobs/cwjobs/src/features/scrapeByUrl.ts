/**
 * Scrape-by-URL feature: explicit CWJobs job links become rows.
 * Every reachable URL is exported; when the view is unavailable a stub
 * row (id + URL) is still exported so nothing is silently dropped.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import { normalizeJobUrl, type CwjobsClient } from '../utils/cwjobsClient.js';
import { emptyJobRecord } from '../types.js';
import { parseJobPage } from '../utils/cwjobsParsers.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: CwjobsClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    for (const rawUrl of input.jobUrls) {
        if (!state.canContinue()) return;
        const { jobId, jobUrl } = normalizeJobUrl(rawUrl);
        const dedupeKey = `job:${jobId || jobUrl}`;
        if (state.isDuplicate(dedupeKey)) continue;

        try {
            const html = await client.fetchJobPage(rawUrl);
            if (html) {
                const job = parseJobPage(html, jobUrl, jobId);
                await ctx.pushData(job, dedupeKey);
                continue;
            }
            const stub = emptyJobRecord();
            stub.featureType = 'scrape_by_url';
            stub.jobId = jobId;
            stub.jobUrl = jobUrl;
            stub.source = 'cwjobs_job_page';
            await ctx.pushData(stub, dedupeKey);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`Skipping this URL: ${safeErrorMessage(error)}`);
        }
    }
}
