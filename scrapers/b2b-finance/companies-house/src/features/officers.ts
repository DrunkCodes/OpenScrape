/**
 * Officers & Directors — one row per officer appointment (current and former)
 * for the companies the user supplied.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { CompaniesHouseClient } from '../utils/companiesHouseClient.js';
import { mapOfficer } from '../utils/mapping.js';
import { COMPANY_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runOfficers(
    input: ActorInput,
    client: CompaniesHouseClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.officersSkip);
        return;
    }

    const maxPerCompany = Math.min(Math.max(input.officersMaxPerCompany ?? 10, 1), 500);
    const activeOnly = input.officersActiveOnly === true;
    const startingTotal = await state.getTotalPushed();

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (companyNumber, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.officersStart(companyNumber, maxPerCompany));

        let page = 1;
        let collected = 0;
        let companyName: string | null = null;

        while (collected < maxPerCompany && (await state.canContinue(maxItems))) {
            let result;
            try {
                result = await client.getOfficers(companyNumber, { page, activeOnly });
            } catch {
                ctx.log.warning(LogMessages.detailsFailed(companyNumber));
                return;
            }

            companyName = companyName ?? result.companyName;

            if (!result.officers.length) {
                if (page === 1) ctx.log.warning(LogMessages.officersNotFound(companyNumber));
                break;
            }
            ctx.log.info(LogMessages.officersPage(companyNumber, page, result.officers.length));

            for (const officer of result.officers) {
                if (collected >= maxPerCompany) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapOfficer(
                    officer,
                    { company_number: companyNumber, company_name: companyName },
                    collected,
                );
                const ok = await ctx.pushData(
                    record,
                    `officer:${companyNumber}:${record.officer_id ?? record.officer_name}:${record.position}`,
                );
                if (!ok) return;
            }

            if (!result.hasMore) break;
            page += 1;
            await jitterPause();
        }

        if (collected) ctx.log.info(LogMessages.officersCompanyDone(companyNumber, collected));
    });

    ctx.log.info(LogMessages.officersDone((await state.getTotalPushed()) - startingTotal));
}
