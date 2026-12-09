/**
 * Scrape-by-URL feature: explicit Job Bank links become full rows.
 * Every reachable URL is exported; failures are logged per URL.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import { normalizeJobUrl, type JobBankClient } from '../utils/jobBankClient.js';
import { parseJobPage } from '../utils/jobBankParsers.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: JobBankClient,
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
            const job = parseJobPage(html, jobUrl, jobId);
            await ctx.pushData(job, dedupeKey);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`Skipping this URL: ${safeErrorMessage(error)}`);
        }
    }
}
