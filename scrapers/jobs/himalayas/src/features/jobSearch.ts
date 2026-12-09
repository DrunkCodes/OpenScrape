/**
 * Job search feature: keyword searches with page-by-page collection.
 * Each record streams to the dataset as it is finalized.
 * Full-details enrichment (when enabled) is added to the same row —
 * every discovered job is exported either way.
 */

import type { JobRecord, NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import { HimalayasClientError, type HimalayasClient, type HimalayasApiJob } from '../utils/himalayasClient.js';
import { enrichRecordWithDetails, mapApiJobToRecord } from '../utils/himalayasMappers.js';
import { sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';
import { LogMessages } from '../utils/actorLog.js';

/** Safety cap on search pages per query. */
const MAX_PAGES_PER_QUERY = 25;

export interface SearchTask {
    keyword: string;
    featureType: JobRecord['featureType'];
    source: string;
    cap: number;
    searchQuery: string | null;
    extra?: {
        company?: string;
    };
}

function taskCountries(input: NormalizedInput): { country?: string; worldwide?: boolean } {
    return {
        country: input.jobCountry || undefined,
        worldwide: input.worldwideOnly || undefined,
    };
}

export async function runSearchTask(
    task: SearchTask,
    input: NormalizedInput,
    client: HimalayasClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const seenOnQuery = new Set<string>();
    const countries = taskCountries(input);
    let collected = 0;
    let page = 1;
    let position = 0;

    while (page <= MAX_PAGES_PER_QUERY && collected < task.cap && state.canContinue()) {
        let data;
        try {
            data = await client.searchJobs({
                q: task.keyword || undefined,
                country: countries.country,
                worldwide: countries.worldwide,
                seniority: input.seniority.length ? input.seniority.join(',') : undefined,
                employmentType: input.employmentType.length ? input.employmentType.join(',') : undefined,
                company: task.extra?.company,
                sort: input.jobSort,
                page,
            });
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            if (error instanceof HimalayasClientError && error.statusCode === 404 && page === 1) {
                ctx.log.info(`No matches for this search — moving on.`);
                return;
            }
            ctx.log.warning(`Search page unavailable: ${safeErrorMessage(error)}`);
            break;
        }

        const jobs: HimalayasApiJob[] = Array.isArray(data.jobs) ? data.jobs : [];
        if (!jobs.length) break;

        const batch: Array<{ record: JobRecord; raw: HimalayasApiJob }> = [];
        for (const raw of jobs) {
            if (collected + batch.length >= task.cap) break;
            position += 1;
            const record = mapApiJobToRecord(raw, {
                featureType: task.featureType,
                source: task.source,
                searchQuery: task.searchQuery,
                searchCountry: input.jobCountry || null,
                position,
            });
            const key = record.jobId || record.jobUrl;
            if (!key || seenOnQuery.has(key)) continue;
            seenOnQuery.add(key);
            if (input.fetchFullDetails) enrichRecordWithDetails(record, raw);
            batch.push({ record, raw });
        }

        for (const { record } of batch) {
            if (!state.canContinue()) return;
            const dedupeKey = `job:${record.jobId || record.jobUrl}`;
            if (state.isDuplicate(dedupeKey)) continue;
            const cont = await ctx.pushData(record, dedupeKey);
            collected += 1;
            if (!cont) return;
        }

        ctx.log.info(`Search "${task.keyword || 'all'}" — ${collected} collected (page ${page})`);

        const total = typeof data.totalCount === 'number' ? data.totalCount : null;
        if (total !== null && position >= total) break;
        if (jobs.length < client.pageSize) break;

        page += 1;
        await sleep(500 + Math.floor(Math.random() * 500));
    }
}

export async function runJobSearch(
    input: NormalizedInput,
    client: HimalayasClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const keywords = input.jobKeywords.length ? input.jobKeywords : [''];
    ctx.log.info(LogMessages.runStart(keywords.length, input.jobCountry));

    for (const keyword of keywords) {
        if (!state.canContinue()) return;
        await runSearchTask(
            {
                keyword,
                featureType: 'job_search',
                source: 'himalayas_search',
                cap: input.jobsPerQuery,
                searchQuery: keyword || null,
            },
            input,
            client,
            ctx,
            state,
        );
    }

    if (!state.getTotalPushed()) {
        ctx.log.warning(LogMessages.noJobs);
    }
}
