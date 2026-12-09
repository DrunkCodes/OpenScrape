import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { IndeedClient } from '../utils/indeedClient.js';
import { companyToSlug } from '../utils/url.js';
import type { JobRunState } from '../utils/runState.js';

/** Run multiple company profiles in parallel. */
export const COMPANY_CONCURRENCY = 4;

export async function runCompanyJobs(
    input: NormalizedInput,
    client: IndeedClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelCompanyStart(input.companyNames.length, COMPANY_CONCURRENCY));

    await mapWithConcurrency(input.companyNames, COMPANY_CONCURRENCY, async (rawCompany) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const slug = companyToSlug(rawCompany);
        const target = input.jobsPerCompany;
        ctx.log.info(LogMessages.companySearchStart(rawCompany, target));

        const pushed = await paginateJobs(
            input,
            client,
            ctx,
            {
                target,
                pageCtx: {
                    baseUrl: input.baseUrl,
                    featureType: 'company_job',
                    searchQuery: null,
                    searchLocation: input.jobLocation || null,
                    searchCompany: rawCompany,
                    includeRaw: input.includeRaw,
                },
                fetchPage: (start) => client.fetchCompanyJobsPage(slug, start),
                onPaused: () => ctx.log.warning(LogMessages.companySearchPaused(rawCompany)),
            },
            state,
        );

        ctx.log.info(LogMessages.companySearchComplete(rawCompany, pushed));
    });
}