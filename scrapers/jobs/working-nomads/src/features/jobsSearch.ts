/**
 * Job search feature.
 *
 * One live-feed pass serves the whole run: the feed already carries every
 * live job with its full description, so search is a fast in-memory filter
 * over title, company, description, tags, category, and location. Detail
 * enrichment (apply-link resolution) runs in place on the capped slice —
 * every job is exported either way.
 */

import type { JobRecord, NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { WorkingNomadsClient } from '../utils/workingNomadsClient.js';
import { feedJobToRecord, matchesCategory, matchesKeyword, matchesLocation } from '../utils/mapping.js';
import { mapWithConcurrency, sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { LogMessages } from '../utils/actorLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

/** Detail enrichment concurrency (512 MB default memory). */
const DETAILS_CONCURRENCY = 4;

/**
 * Filter the live feed down to the jobs this run should export.
 *
 * The cap is per keyword: every keyword collects up to `jobsMaxResults`
 * matches (in live-feed order), so two keywords can yield up to twice the
 * cap. An empty keyword list browses the whole feed as a single pass capped
 * at `jobsMaxResults`. `0` means no cap. Category/location filters apply to
 * every pass. Each row is tagged with the keyword (or browse context) that
 * collected it.
 */
export function filterFeedJobs(input: NormalizedInput, jobs: JobRecord[]): JobRecord[] {
    const keywords = input.jobKeywords.map((k) => k.trim()).filter(Boolean);
    const cap = input.jobsMaxResults;
    const browseContext = [...input.jobCategories, input.jobLocation].filter(Boolean).join(' ') || null;

    const base = jobs.filter((job) => {
        if (input.jobCategories.length && !input.jobCategories.some((c) => matchesCategory(job, c))) {
            return false;
        }
        if (!matchesLocation(job, input.jobLocation)) return false;
        return true;
    });

    const keyOf = (job: JobRecord): string =>
        `job:${job.jobId ?? job.jobUrl ?? `${job.title ?? ''}|${job.companyName ?? ''}`}`;

    // Browse mode: one pass over everything.
    if (!keywords.length) {
        const sliced = cap > 0 ? base.slice(0, cap) : base;
        for (const job of sliced) job.searchQuery = browseContext;
        return sliced;
    }

    // Keyword mode: each keyword gets its own capped pass; rows are shared
    // (first matching keyword tags the row).
    const out: JobRecord[] = [];
    const seen = new Set<string>();
    for (const keyword of keywords) {
        let taken = 0;
        for (const job of base) {
            if (cap > 0 && taken >= cap) break;
            const key = keyOf(job);
            if (seen.has(key)) continue;
            if (!matchesKeyword(job, keyword)) continue;
            job.searchQuery = keyword;
            seen.add(key);
            out.push(job);
            taken += 1;
        }
    }
    return out;
}

/**
 * Add apply destinations to a capped slice of rows in place. Best-effort:
 * rows without a resolvable destination are still exported.
 */
export async function enrichJobDetails(
    client: WorkingNomadsClient,
    jobs: JobRecord[],
    ctx: RunContext,
): Promise<void> {
    if (!jobs.length) return;
    ctx.log.info(LogMessages.enrichStart(jobs.length));
    await mapWithConcurrency(jobs, DETAILS_CONCURRENCY, async (job) => {
        try {
            if (job.jobUrl) {
                const applyUrl = await client.resolveApplyUrl(job.jobUrl);
                if (applyUrl) job.applyUrl = applyUrl;
            }
            job.detailsFetched = true;
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            // Enrichment is best-effort — the row is exported either way.
            job.detailsFetched = true;
            ctx.log.warning(
                LogMessages.enrichUnavailable(job.title ?? 'this job', safeErrorMessage(error)),
            );
        }
        await sleep(300 + Math.floor(Math.random() * 400));
    });
}

/** Push one record through the shared dedupe + spend-guard pipeline. */
export async function pushRecord(
    record: JobRecord,
    ctx: RunContext,
    state: RunState,
): Promise<boolean> {
    if (!state.canContinue()) return false;
    const key = `job:${record.jobId ?? record.jobUrl ?? record.title}`;
    if (state.isDuplicate(key)) return true;
    return ctx.pushData(record, key);
}

/**
 * Run the job search feature: one feed pass, filter, cap, optionally
 * enrich in place, then stream rows to the dataset as they are finalized.
 */
export async function runJobSearch(
    input: NormalizedInput,
    client: WorkingNomadsClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    ctx.log.info(LogMessages.searchStart);
    const feed = await client.fetchFeed();
    const all = feed.map((row) => feedJobToRecord(row, null, 'job_search'));
    const matched = filterFeedJobs(input, all);

    if (!matched.length) {
        ctx.log.warning(LogMessages.searchNoMatch);
        return;
    }
    ctx.log.info(LogMessages.searchMatched(feed.length, matched.length));

    if (input.enableJobDetails) {
        await enrichJobDetails(client, matched, ctx);
    }

    for (const job of matched) {
        if (!state.canContinue()) return;
        const ok = await pushRecord(job, ctx, state);
        if (!ok) return;
    }
}
