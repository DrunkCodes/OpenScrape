import { expandJobKeywords } from '../discovery/jobQueryPlanner.js';
import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { JobRunState } from '../utils/runState.js';
import type { ZipRecruiterClient } from '../utils/ziprecruiterClient.js';

export const KEYWORD_CONCURRENCY = 4;

export async function runJobs(
    input: NormalizedInput,
    client: ZipRecruiterClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    const queries = input.jobKeywords.length ? input.jobKeywords : [''];

    ctx.log.info(LogMessages.parallelSearchStart(queries.length, KEYWORD_CONCURRENCY));

    await mapWithConcurrency(queries, KEYWORD_CONCURRENCY, async (query) => {
        if (!(await state.canContinue(input.maxItems)) || (await state.isSpendingLimitReached())) return;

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
                    query: kw,
                    pageCtx: {
                        featureType: 'job',
                        searchQuery: query || kw || null,
                        searchLocation: input.jobLocation || null,
                        searchCompany: input.jobCompany || null,
                        includeRaw: input.includeRaw,
                        fetchJobDetails: input.fetchJobDetails,
                    },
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