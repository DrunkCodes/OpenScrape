/**
 * Company jobs feature: openings at named employers.
 * Runs one live search per employer name; rows carry the employer as context.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { GuardianJobsClient } from '../utils/guardianJobsClient.js';
import { runOneSearch } from './jobSearch.js';

export async function runCompanyJobs(
    input: NormalizedInput,
    client: GuardianJobsClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    for (const company of input.companyNames) {
        if (!state.canContinue()) return;
        await runOneSearch(
            company,
            input.jobLocation,
            input.jobsPerCompany,
            'company_jobs',
            'guardian_company_search',
            input,
            client,
            ctx,
            state,
        );
    }
}
