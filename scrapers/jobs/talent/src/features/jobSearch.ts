/**
 * Job search feature: keyword + location searches with page-by-page
 * collection. Each record streams to the dataset as it is finalized.
 * Full-details enrichment (when enabled) is added to the same row —
 * every discovered job is exported either way.
 */

import type { JobRecord, NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { TalentClient } from '../utils/talentClient.js';
import { enrichFromJobPage, parseSearchPage } from '../utils/talentParsers.js';
import { mapWithConcurrency, sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';
import { LogMessages } from '../utils/actorLog.js';

/** Detail pages fetched in parallel (polite: small). */
const DETAILS_CONCURRENCY = 3;
/** Safety cap on search pages per query. */
const MAX_PAGES_PER_QUERY = 50;
/** Cards per search page. */
const PAGE_SIZE = 20;

async function enrichBatch(
    jobs: JobRecord[],
    client: TalentClient,
    ctx: RunContext,
): Promise<void> {
    await mapWithConcurrency(jobs, DETAILS_CONCURRENCY, async (job) => {
        if (!job.jobId) return;
        try {
            const html = await client.fetchJobPage(job.jobId);
            enrichFromJobPage(job, html);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            // Best-effort — the row is exported either way.
            ctx.log.warning(`Full details unavailable for this job: ${safeErrorMessage(error)}`);
        }
        await sleep(400 + Math.floor(Math.random() * 500));
    });
}

export async function runOneSearch(
    keyword: string,
    location: string,
    cap: number,
    featureType: JobRecord['featureType'],
    source: string,
    input: NormalizedInput,
    client: TalentClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const seenOnQuery = new Set<string>();
    let collected = 0;
    let page = 1;
    let consecutiveEmpty = 0;

    while (page <= MAX_PAGES_PER_QUERY && collected < cap && consecutiveEmpty < 2 && state.canContinue()) {
        let html: string;
        try {
            html = await client.fetchSearchPage(keyword, location, page);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`Search page unavailable: ${safeErrorMessage(error)}`);
            break;
        }

        const cards = parseSearchPage(html, {
            searchQuery: keyword || null,
            searchLocation: location || null,
            featureType,
            source,
        }).filter((job) => {
            const key = job.jobId || job.jobUrl;
            if (!key || seenOnQuery.has(key)) return false;
            seenOnQuery.add(key);
            return true;
        });

        if (!cards.length) {
            consecutiveEmpty += 1;
            page += 1;
            continue;
        }
        consecutiveEmpty = 0;

        const batch = cards.slice(0, cap - collected);
        if (input.fetchFullDetails && batch.length) {
            ctx.log.info(LogMessages.detailsProgress(0, batch.length));
            await enrichBatch(batch, client, ctx);
        }

        for (const job of batch) {
            if (!state.canContinue()) return;
            const dedupeKey = `job:${job.jobId || job.jobUrl}`;
            if (state.isDuplicate(dedupeKey)) continue;
            const cont = await ctx.pushData(job, dedupeKey);
            collected += 1;
            if (!cont) return;
        }

        ctx.log.info(`Search "${keyword || 'all'}" — ${collected} collected (page ${page})`);
        if (cards.length < PAGE_SIZE) break;

        page += 1;
        await sleep(700 + Math.floor(Math.random() * 600));
    }
}

export async function runJobSearch(
    input: NormalizedInput,
    client: TalentClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const keywords = input.jobKeywords.length ? input.jobKeywords : [''];
    ctx.log.info(LogMessages.runStart(keywords.length, input.jobLocation));

    for (const keyword of keywords) {
        if (!state.canContinue()) return;
        await runOneSearch(keyword, input.jobLocation, input.jobsPerQuery, 'job_search', 'talent_search', input, client, ctx, state);
    }

    if (!state.getTotalPushed()) {
        ctx.log.warning(LogMessages.noJobs);
    }
}


