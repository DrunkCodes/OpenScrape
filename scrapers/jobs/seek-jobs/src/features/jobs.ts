import { expandJobKeywords } from '../discovery/jobQueryPlanner.js';
import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext, SearchRequest } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { SeekClient } from '../utils/seekClient.js';
import type { JobRunState } from '../utils/runState.js';

export const KEYWORD_CONCURRENCY = 4;

function buildSearchRequest(input: NormalizedInput, query: string, page: number): SearchRequest {
    return {
        keywords: query,
        where: input.jobLocation,
        companyName: input.jobCompany || undefined,
        page,
        jobTypes: input.jobTypes,
        jobRemote: input.jobRemote,
        datePosted: input.jobDatePosted,
        sort: input.jobSort,
    };
}

export async function runJobs(
    input: NormalizedInput,
    client: SeekClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    const queries = input.jobKeywords.length ? input.jobKeywords : [''];

    ctx.log.info(LogMessages.parallelSearchStart(queries.length));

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
                        baseUrl: input.site.baseUrl,
                        featureType: 'job',
                        searchQuery: query || kw || null,
                        searchLocation: input.jobLocation || null,
                        searchCompany: input.jobCompany || null,
                        includeRaw: input.includeRaw,
                    },
                    buildRequest: (page) => buildSearchRequest(input, kw, page),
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