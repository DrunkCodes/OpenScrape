import { paginateJobs } from './jobsCore.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { ReedClient } from '../utils/reedClient.js';
import { normalizeCompanyPath } from '../utils/url.js';
import type { JobRunState } from '../utils/runState.js';

export const COMPANY_CONCURRENCY = 4;

export async function runCompanyJobs(
    input: NormalizedInput,
    client: ReedClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelCompanyStart(input.companyUrls.length));

    await mapWithConcurrency(input.companyUrls, COMPANY_CONCURRENCY, async (rawCompanyUrl) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const companyPath = normalizeCompanyPath(rawCompanyUrl);
        const target = input.jobsPerCompany;
        ctx.log.info(LogMessages.companySearchStart(companyPath, target));

        const pushed = await paginateJobs(
            input,
            client,
            ctx,
            {
                target,
                pageCtx: {
                    featureType: 'company_job',
                    searchQuery: null,
                    searchLocation: input.jobLocation || null,
                    searchCompany: companyPath,
                    includeRaw: input.includeRaw,
                    filters: {
                        title: input.jobTitle || undefined,
                        company: input.jobCompany || undefined,
                        datePosted: input.jobDatePosted,
                    },
                },
                fetchPage: (pageNo) => client.fetchCompanyJobsPage(companyPath, pageNo),
                onPaused: () => ctx.log.warning(LogMessages.companySearchPaused(companyPath)),
            },
            state,
        );

        ctx.log.info(LogMessages.companySearchComplete(companyPath, pushed));
    });
}