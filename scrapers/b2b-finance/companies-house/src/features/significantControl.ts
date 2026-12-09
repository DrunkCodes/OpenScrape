/**
 * Ownership — one row per registered person with significant control, or per
 * ownership statement, for the companies the user supplied.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { CompaniesHouseClient } from '../utils/companiesHouseClient.js';
import { mapOwnership } from '../utils/mapping.js';
import { COMPANY_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runSignificantControl(
    input: ActorInput,
    client: CompaniesHouseClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.ownershipSkip);
        return;
    }

    const maxPerCompany = Math.min(Math.max(input.significantControlMaxPerCompany ?? 10, 1), 500);
    const startingTotal = await state.getTotalPushed();

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (companyNumber, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.ownershipStart(companyNumber, maxPerCompany));

        let result;
        try {
            result = await client.getOwnership(companyNumber);
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(companyNumber));
            return;
        }

        if (!result.owners.length) {
            ctx.log.info(LogMessages.ownershipNotFound(companyNumber));
            return;
        }

        const totalOwners = result.owners.length;
        let collected = 0;

        for (const owner of result.owners) {
            if (collected >= maxPerCompany) break;
            if (!(await state.canContinue(maxItems))) break;
            collected += 1;
            const record = mapOwnership(
                owner,
                { company_number: companyNumber, company_name: result.companyName },
                collected,
                totalOwners,
            );
            const ok = await ctx.pushData(
                record,
                `owner:${companyNumber}:${record.owner_name ?? record.statement ?? record.position}`,
            );
            if (!ok) return;
        }

        if (collected) ctx.log.info(LogMessages.ownershipCompanyDone(companyNumber, collected));
    });

    ctx.log.info(LogMessages.ownershipDone((await state.getTotalPushed()) - startingTotal));
}
