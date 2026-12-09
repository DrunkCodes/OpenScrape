import { expandJobKeywords } from '../discovery/jobQueryPlanner.js';
import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext, SearchRequest } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { IndeedClient } from '../utils/indeedClient.js';
import type { JobRunState } from '../utils/runState.js';

/** Run multiple keywords in parallel. */
export const KEYWORD_CONCURRENCY = 4;

function buildSearchRequest(input: NormalizedInput, query: string, start: number): SearchRequest {
    return {
        query,
        location: input.jobLocation,
        company: input.jobCompany || undefined,
        start,
        datePosted: input.jobDatePosted,
        sort: input.jobSort,
        jobTypes: input.jobTypes,
        experienceLevels: input.jobExperienceLevels,
        remoteFilter: input.jobRemote,
        radiusMiles: input.radiusMiles,
    };
}

export async function runJobs(
    input: NormalizedInput,
    client: IndeedClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    const queries = input.jobKeywords.length ? input.jobKeywords : [''];

    ctx.log.info(LogMessages.parallelSearchStart(queries.length, KEYWORD_CONCURRENCY));

    await mapWithConcurrency(queries, KEYWORD_CONCURRENCY, async (query) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const target = input.jobsPerQuery;
        ctx.log.info(LogMessages.jobSearchStart(query, input.jobLocation, target));

        const keywordVariants = expandJobKeywords(
            query,
            { title: input.jobTitle, company: input.jobCompany, location: input.jobLocation },
            target,
        );

        let pushedForQuery = 0;

        for (const kw of keywordVariants) {
            if (pushedForQuery >= target) break;
            if (!(await state.canContinue(input.maxItems))) break;

            const remaining = target - pushedForQuery;
            const pushed = await paginateJobs(
                input,
                client,
                ctx,
                {
                    target: remaining,
                    pageCtx: {
                        baseUrl: input.baseUrl,
                        featureType: 'job',
                        searchQuery: query || kw || null,
                        searchLocation: input.jobLocation || null,
                        searchCompany: input.jobCompany || null,
                        includeRaw: input.includeRaw,
                    },
                    fetchPage: (start) => client.fetchSearchPage(buildSearchRequest(input, kw, start)),
                    onPaused: () => ctx.log.warning(LogMessages.jobSearchPaused),
                },
                state,
            );

            pushedForQuery += pushed;
            if (pushed === 0) break;
        }

        ctx.log.info(LogMessages.jobSearchComplete(query, pushedForQuery));
    });

    const total = await state.getTotalPushed();
    ctx.log.info(LogMessages.jobRunPartial(total));
}