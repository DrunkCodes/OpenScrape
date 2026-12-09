/**
 * Company Details — full registered profile rows for the companies the user
 * supplied by number or link. Contact details are added to the same row when
 * that checkbox is on; nothing is ever dropped.
 */

import type { ActorInput, CompanyDetailsRecord, RunContext } from '../types.js';
import type { CompaniesHouseClient } from '../utils/companiesHouseClient.js';
import { mapCompanyDetails, mergeLeadDetailsIntoDetails } from '../utils/mapping.js';
import { loadLeadDetails } from '../utils/companyEnrichment.js';
import { COMPANY_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runCompanyDetails(
    input: ActorInput,
    client: CompaniesHouseClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    const wantLeadDetails = input.lookupContactDetails === true;
    const startingTotal = await state.getTotalPushed();
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (companyNumber, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();

        try {
            const profile = await client.getCompanyProfile(companyNumber);
            let record: CompanyDetailsRecord = mapCompanyDetails(profile);

            if (wantLeadDetails) {
                const lead = await loadLeadDetails(
                    client,
                    record.company_name,
                    record.registered_office_address,
                );
                record = mergeLeadDetailsIntoDetails(record, lead);
            }

            const ok = await ctx.pushData(record, `details:${companyNumber}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsMissing(companyNumber));
        }
    });

    ctx.log.info(LogMessages.detailsDone((await state.getTotalPushed()) - startingTotal));
}
