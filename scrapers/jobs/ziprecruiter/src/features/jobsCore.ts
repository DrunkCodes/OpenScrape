import { jobFromApiResult } from '../parsers/job.js';
import type { AppJobResult, NormalizedInput, RunContext, SearchRequest } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { apiRemoteParam, passesApiJobFilters } from '../utils/filters.js';
import type { JobRunState } from '../utils/runState.js';
import type { ZipRecruiterClient } from '../utils/ziprecruiterClient.js';

export interface JobPageContext {
    featureType: 'job' | 'company_job';
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    includeRaw: boolean;
    fetchJobDetails: boolean;
}

/** MCP returns 5 jobs per request. */
const MCP_JOBS_PER_PAGE = 5;
/** Extra pages beyond the minimum so post-filters/dedup don't cap results early. */
const FILTER_PAGE_BUFFER = 4;
const MIN_FILTER_PAGES = 20;
const ABSOLUTE_MAX_PAGES = 2500;
/** Stop after this many consecutive pages that add zero new jobs (API exhausted/repeating). */
const MAX_STALE_PAGES = 8;

/** Scale page budget with jobsPerQuery so large targets can always paginate enough. */
export function maxFilterPagesForTarget(target: number): number {
    const needed = Math.ceil(Math.max(target, 1) / MCP_JOBS_PER_PAGE);
    return Math.min(Math.max(MIN_FILTER_PAGES, needed * FILTER_PAGE_BUFFER), ABSOLUTE_MAX_PAGES);
}

function buildBaseRequest(input: NormalizedInput, query: string): Omit<SearchRequest, 'continueFrom' | 'page'> {
    const search = input.jobTitle && !query ? input.jobTitle : query;
    return {
        search: search || input.jobCompany || 'jobs',
        location: input.jobLocation,
        radiusMiles: input.radiusMiles,
        daysAgo: null,
        jobTypes: input.jobTypes,
        jobRemote: input.jobRemote,
        experienceLevels: input.jobExperienceLevels,
        salaryMin: input.salaryMin,
        salaryMax: input.salaryMax,
        company: input.jobCompany || undefined,
        skills: input.jobSkills.length ? input.jobSkills : undefined,
        remoteOnly: apiRemoteParam(input.jobRemote),
        easyApply: input.easyApply,
        sort: input.jobSort,
    };
}

export async function paginateJobs(
    input: NormalizedInput,
    client: ZipRecruiterClient,
    ctx: RunContext,
    options: {
        target: number;
        pageCtx: JobPageContext;
        query: string;
        onPaused?: () => void;
    },
    state: JobRunState,
): Promise<number> {
    let pushed = 0;
    let continueToken: string | null = null;
    let pageNumber = 1;
    let pagesFetched = 0;
    let stalePages = 0;
    const maxFilterPages = maxFilterPagesForTarget(options.target);
    const daysAgo = client.daysForFilter(input.jobDatePosted);
    const base = buildBaseRequest(input, options.query);

    while (pushed < options.target && pagesFetched < maxFilterPages && (await state.canContinue(input.maxItems))) {
        const pushedBeforePage = pushed;
        let page;
        try {
            const request: SearchRequest = {
                ...base,
                daysAgo,
                continueFrom: continueToken,
                page: pageNumber,
            };
            page = await client.searchJobsPage(request);
        } catch {
            options.onPaused?.();
            break;
        }

        pagesFetched += 1;
        ctx.log.info(LogMessages.jobSearchPage(options.query, pageNumber, page.jobs.length));
        if (!page.jobs.length) break;

        for (const rawJob of page.jobs) {
            if (pushed >= options.target) break;
            if (!(await state.canContinue(input.maxItems))) break;

            const listingKey = rawJob.listing_key;
            if (!listingKey) continue;
            if (input.excludeListingKeys.includes(listingKey)) continue;
            if (await state.hasListingKey(listingKey)) continue;
            if (!passesApiJobFilters(rawJob as AppJobResult, input)) continue;
            if (!(await state.claimListingKey(listingKey, input.maxItems))) continue;

            const record = jobFromApiResult(rawJob as AppJobResult, {
                ...options.pageCtx,
                position: pushed + 1,
                totalJobsCount: page.totalJobsCount,
                fetchFullDescription: options.pageCtx.fetchJobDetails,
            });
            if (!record) {
                continue;
            }

            const shouldContinue = await ctx.pushData(record);
            pushed += 1;
            if (!shouldContinue) break;
        }

        if (pushed === pushedBeforePage) {
            stalePages += 1;
            if (stalePages >= MAX_STALE_PAGES) break;
        } else {
            stalePages = 0;
        }

        if (page.source === 'partner' && page.continueToken?.startsWith('page:')) {
            pageNumber = Number(page.continueToken.split(':')[1]) || pageNumber + 1;
            continueToken = null;
        } else if (page.source === 'mcp' && page.continueToken?.startsWith('offset:')) {
            continueToken = page.continueToken;
            pageNumber += 1;
        } else {
            continueToken = page.continueToken;
            pageNumber += 1;
        }

        if (!page.continueToken) break;
    }

    return pushed;
}