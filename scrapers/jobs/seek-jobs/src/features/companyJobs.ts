import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { SeekClient } from '../utils/seekClient.js';
import type { JobRunState } from '../utils/runState.js';

export const COMPANY_CONCURRENCY = 4;

export async function runCompanyJobs(
    input: NormalizedInput,
    client: SeekClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelCompanyStart(input.companyNames.length));

    await mapWithConcurrency(input.companyNames, COMPANY_CONCURRENCY, async (company) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const target = input.jobsPerCompany;
        ctx.log.info(LogMessages.companySearchStart(company, target));

        const pushed = await paginateJobs(
            input,
            client,
            ctx,
            {
                target,
                pageCtx: {
                    baseUrl: input.site.baseUrl,
                    featureType: 'company_job',
                    searchQuery: null,
                    searchLocation: input.jobLocation || null,
                    searchCompany: company,
                    includeRaw: input.includeRaw,
                },
                buildRequest: (page) => ({
                    keywords: '',
                    where: input.jobLocation,
                    companyName: company,
                    page,
                    jobTypes: input.jobTypes,
                    jobRemote: input.jobRemote,
                    datePosted: input.jobDatePosted,
                    sort: input.jobSort,
                }),
                onPaused: () => ctx.log.warning(LogMessages.companySearchPaused(company)),
            },
            state,
        );

        ctx.log.info(LogMessages.companySearchComplete(company, pushed));
    });
}