import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { JobRunState } from '../utils/runState.js';
import type { ZipRecruiterClient } from '../utils/ziprecruiterClient.js';

export const COMPANY_CONCURRENCY = 3;

export async function runCompanyJobs(
    input: NormalizedInput,
    client: ZipRecruiterClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelCompanyStart(input.companyNames.length, COMPANY_CONCURRENCY));

    await mapWithConcurrency(input.companyNames, COMPANY_CONCURRENCY, async (company) => {
        if (!(await state.canContinue(input.maxItems)) || (await state.isSpendingLimitReached())) return;

        const target = input.jobsPerCompany;
        ctx.log.info(LogMessages.companySearchStart(company, target));

        const pushed = await paginateJobs(
            input,
            client,
            ctx,
            {
                target,
                query: company,
                pageCtx: {
                    featureType: 'company_job',
                    searchQuery: company,
                    searchLocation: input.jobLocation || null,
                    searchCompany: company,
                    includeRaw: input.includeRaw,
                    fetchJobDetails: input.fetchJobDetails,
                },
                onPaused: () => ctx.log.warning(LogMessages.companySearchPaused(company)),
            },
            state,
        );

        ctx.log.info(LogMessages.companySearchComplete(company, pushed));
    });
}