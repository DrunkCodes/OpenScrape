/**
 * Company Details — full public profile rows for the companies the user
 * supplied by link or as `jurisdiction/number`. Contact details are added to
 * the same row when that checkbox is on; nothing is ever dropped.
 */

import type { ActorInput, CompanyDetailsRecord, RunContext } from '../types.js';
import type { OpenCorporatesClient } from '../utils/openCorporatesClient.js';
import { mapCompanyDetails, mergeLeadDetailsIntoDetails } from '../utils/mapping.js';
import { loadCompanyProfile, loadLeadDetails } from '../utils/companyEnrichment.js';
import { COMPANY_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runCompanyDetails(
    input: ActorInput,
    client: OpenCorporatesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    const wantLeadDetails = input.enableLeadDetails === true;
    const startingTotal = await state.getTotalPushed();
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();

        try {
            const profile = await loadCompanyProfile(client, target.jurisdictionCode, target.companyNumber);
            if (!profile) {
                ctx.log.warning(LogMessages.detailsMissing(`${target.jurisdictionCode}/${target.companyNumber}`));
                return;
            }

            let record: CompanyDetailsRecord = mapCompanyDetails(profile);

            if (wantLeadDetails) {
                const lead = await loadLeadDetails(client, record.company_name);
                record = mergeLeadDetailsIntoDetails(record, lead);
            }

            const key = `details:${target.jurisdictionCode}/${target.companyNumber}`;
            if (!(await ctx.pushData(record, key))) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target.companyNumber));
        }
    });

    ctx.log.info(LogMessages.detailsDone((await state.getTotalPushed()) - startingTotal));
}
