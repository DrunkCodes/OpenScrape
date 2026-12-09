/**
 * Company jobs feature: live openings at named employers.
 * Runs one filtered search per company slug; rows carry the employer as context.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { HimalayasClient } from '../utils/himalayasClient.js';
import { runSearchTask } from './jobSearch.js';

export async function runCompanyJobs(
    input: NormalizedInput,
    client: HimalayasClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    for (const slug of input.companySlugs) {
        if (!state.canContinue()) return;
        await runSearchTask(
            {
                keyword: '',
                featureType: 'company_jobs',
                source: 'himalayas_company',
                cap: input.jobsPerCompany,
                searchQuery: slug,
                extra: { company: slug },
            },
            input,
            client,
            ctx,
            state,
        );
    }
}
