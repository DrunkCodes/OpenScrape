import { mapDetailJob, mapSearchJob, passesJobFilters } from '../parsers/job.js';
import type { FeatureType, JobFilterOptions, NormalizedInput, ReedSearchJob, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { ReedApiError, type ReedClient } from '../utils/reedClient.js';
import type { JobRunState } from '../utils/runState.js';

export const JOB_DETAIL_CONCURRENCY = 4;

export interface JobPageContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    includeRaw: boolean;
    filters?: JobFilterOptions;
}

async function enrichAndPushJob(
    input: NormalizedInput,
    client: ReedClient,
    ctx: RunContext,
    job: ReedSearchJob,
    pageCtx: JobPageContext,
    position: number,
    totalResultsCount: number | null,
): Promise<boolean> {
    let record = mapSearchJob(job, {
        featureType: pageCtx.featureType,
        searchQuery: pageCtx.searchQuery ?? null,
        searchLocation: pageCtx.searchLocation ?? null,
        searchCompany: pageCtx.searchCompany ?? null,
        position,
        totalResultsCount,
        includeRaw: pageCtx.includeRaw,
    });
    if (!record) return false;

    if (input.fetchJobDetails) {
        try {
            const detail = await client.fetchJobDetail(record.jobUrl);
            if (detail) {
                record = mapDetailJob(detail, {
                    featureType: pageCtx.featureType,
                    searchQuery: pageCtx.searchQuery ?? null,
                    searchLocation: pageCtx.searchLocation ?? null,
                    searchCompany: pageCtx.searchCompany ?? null,
                    position,
                    totalResultsCount,
                    includeRaw: pageCtx.includeRaw,
                }, record) ?? record;
            }
        } catch (error) {
            if (!(error instanceof ReedApiError && error.statusCode === 404)) {
                ctx.log.warning(LogMessages.jobListingUnavailable(record.title));
            }
        }
    }

    await ctx.pushData(record);
    return true;
}

export async function paginateJobs(
    input: NormalizedInput,
    client: ReedClient,
    ctx: RunContext,
    options: {
        target: number;
        pageCtx: JobPageContext;
        fetchPage: (pageNo: number) => Promise<{ count: number; jobs: ReedSearchJob[]; pageNo: number; pageSize: number }>;
        onPaused?: () => void;
    },
    state: JobRunState,
): Promise<number> {
    let pushed = 0;
    let pageNo = 1;

    while (pushed < options.target && (await state.canContinue(input.maxItems))) {
        let page;
        try {
            page = await options.fetchPage(pageNo);
        } catch {
            options.onPaused?.();
            break;
        }

        const jobs = page.jobs ?? [];
        if (!jobs.length) break;

        const batch: Array<{ job: ReedSearchJob; position: number; jobId: string }> = [];
        for (const job of jobs) {
            if (pushed + batch.length >= options.target) break;
            if (!(await state.canContinue(input.maxItems))) break;
            if (options.pageCtx.filters && !passesJobFilters(job, options.pageCtx.filters)) continue;

            const jobId = String(job.jobDetail?.jobId ?? '');
            if (!jobId || (await state.hasJobKey(jobId))) continue;

            batch.push({ job, position: pushed + batch.length + 1, jobId });
        }

        if (batch.length) {
            const results = await mapWithConcurrency(batch, JOB_DETAIL_CONCURRENCY, async ({ job, position, jobId }) => {
                if (!(await state.claimJobKey(jobId, input.maxItems))) return false;
                return enrichAndPushJob(
                    input,
                    client,
                    ctx,
                    job,
                    options.pageCtx,
                    position,
                    page.count ?? null,
                );
            });
            pushed += results.filter(Boolean).length;
        }

        if (jobs.length < page.pageSize) break;
        pageNo += 1;
    }

    return pushed;
}