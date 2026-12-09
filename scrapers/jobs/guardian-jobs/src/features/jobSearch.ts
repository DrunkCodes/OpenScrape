/**
 * Job search feature: keyword + location searches with page-by-page
 * collection. Each record streams to the dataset as it is finalized.
 * Full-details enrichment (when enabled) is added to the same row —
 * every discovered job is exported either way.
 */

import type { JobRecord, NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { GuardianJobsClient } from '../utils/guardianJobsClient.js';
import { enrichFromJobPage, hasNextPage, parseSearchPage } from '../utils/guardianJobsParsers.js';
import { mapWithConcurrency, sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';
import { LogMessages } from '../utils/actorLog.js';

/** Detail pages fetched in parallel (polite: small). */
const DETAILS_CONCURRENCY = 3;
/** Safety cap on search pages per query. */
const MAX_PAGES_PER_QUERY = 20;
/** Cards per search page (site shows ~10-20). */
const PAGE_SIZE = 10;

async function enrichBatch(
    jobs: JobRecord[],
    client: GuardianJobsClient,
    ctx: RunContext,
): Promise<void> {
    await mapWithConcurrency(jobs, DETAILS_CONCURRENCY, async (job) => {
        if (!job.jobUrl) return;
        try {
            const html = await client.fetchJobPage(job.jobUrl);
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
    client: GuardianJobsClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const seenOnQuery = new Set<string>();
    let collected = 0;
    let page = 1;
    let consecutiveEmpty = 0;
    let positionBase = 0;
    let effectiveLocation = location;
    let locationFallbackUsed = false;

    while (page <= MAX_PAGES_PER_QUERY && collected < cap && consecutiveEmpty < 2 && state.canContinue()) {
        let html: string;
        try {
            html = await client.fetchSearchPage(keyword, effectiveLocation, page);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`Search page unavailable: ${safeErrorMessage(error)}`);
            break;
        }

        const parseCards = (pageHtml: string): JobRecord[] =>
            parseSearchPage(pageHtml, {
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

        let cards = parseCards(html);

        // A location filter that matches nothing on the first page would
        // otherwise end the search with zero rows. Fall back once to the
        // same keyword unfiltered so the run still exports what exists.
        if (!cards.length && page === 1 && effectiveLocation && !locationFallbackUsed) {
            locationFallbackUsed = true;
            effectiveLocation = '';
            ctx.log.info(
                `No matches in ${location} — showing results from all locations for this search.`,
            );
            try {
                html = await client.fetchSearchPage(keyword, effectiveLocation, page);
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
                ctx.log.warning(`Search page unavailable: ${safeErrorMessage(error)}`);
                break;
            }
            cards = parseCards(html);
        }
        for (const card of cards) {
            if (card.position != null) card.position = positionBase + card.position;
        }
        positionBase += cards.length;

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
        if (cards.length < PAGE_SIZE && !hasNextPage(html, page)) break;
        if (!hasNextPage(html, page) && cards.length < PAGE_SIZE) break;

        page += 1;
        await sleep(700 + Math.floor(Math.random() * 600));
    }
}

export async function runJobSearch(
    input: NormalizedInput,
    client: GuardianJobsClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const keywords = input.jobKeywords.length ? input.jobKeywords : [''];
    ctx.log.info(LogMessages.runStart(keywords.length, input.jobLocation));

    for (const keyword of keywords) {
        if (!state.canContinue()) return;
        await runOneSearch(keyword, input.jobLocation, input.jobsPerQuery, 'job_search', 'guardian_search', input, client, ctx, state);
    }

    if (!state.getTotalPushed()) {
        ctx.log.warning(LogMessages.noJobs);
    }
}
