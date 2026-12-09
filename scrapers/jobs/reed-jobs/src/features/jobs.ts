import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext, SearchRequest } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { ReedClient } from '../utils/reedClient.js';
import type { JobRunState } from '../utils/runState.js';

export const KEYWORD_CONCURRENCY = 4;

function buildSearchRequest(input: NormalizedInput, query: string, pageNo: number): SearchRequest {
    return {
        keywords: query,
        location: input.jobLocation,
        company: input.jobCompany || undefined,
        pageNo,
        jobTypes: input.jobTypes,
        jobEmploymentHours: input.jobEmploymentHours,
        jobRemote: input.jobRemote,
        jobSort: input.jobSort,
        graduateOnly: input.graduateOnly,
        directEmployerOnly: input.directEmployerOnly,
        hideTrainingJobs: input.hideTrainingJobs,
        salaryFrom: input.salaryFrom,
        salaryTo: input.salaryTo,
        proximityMiles: input.proximityMiles,
    };
}

export async function runJobs(
    input: NormalizedInput,
    client: ReedClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    const queries = input.jobKeywords.length ? input.jobKeywords : [''];

    ctx.log.info(LogMessages.parallelSearchStart(queries.length));

    await mapWithConcurrency(queries, KEYWORD_CONCURRENCY, async (query) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const target = input.jobsPerQuery;
        ctx.log.info(LogMessages.jobSearchStart(query, input.jobLocation, target));

        const pushed = await paginateJobs(
            input,
            client,
            ctx,
            {
                target,
                pageCtx: {
                    featureType: 'job',
                    searchQuery: query || null,
                    searchLocation: input.jobLocation || null,
                    searchCompany: input.jobCompany || null,
                    includeRaw: input.includeRaw,
                    filters: {
                        keyword: query || undefined,
                        title: input.jobTitle || undefined,
                        company: input.jobCompany || undefined,
                        datePosted: input.jobDatePosted,
                    },
                },
                fetchPage: (pageNo) => client.fetchSearchPage(buildSearchRequest(input, query, pageNo)),
                onPaused: () => ctx.log.warning(LogMessages.jobSearchPaused),
            },
            state,
        );

        ctx.log.info(LogMessages.jobSearchComplete(query, pushed));
    });

    const total = await state.getTotalPushed();
    ctx.log.info(LogMessages.jobRunPartial(total));
}