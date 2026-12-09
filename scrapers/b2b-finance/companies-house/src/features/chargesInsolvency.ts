/**
 * Charges & Insolvency — one row per registered charge and one row per
 * insolvency case. Companies with neither simply produce no extra rows.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { CompaniesHouseClient } from '../utils/companiesHouseClient.js';
import { mapCharge, mapInsolvencyCase } from '../utils/mapping.js';
import { COMPANY_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runChargesAndInsolvency(
    input: ActorInput,
    client: CompaniesHouseClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.chargesSkip);
        return;
    }

    const maxPerCompany = Math.min(Math.max(input.chargesMaxPerCompany ?? 10, 1), 500);
    const startingTotal = await state.getTotalPushed();

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (companyNumber, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.chargesStart(companyNumber, maxPerCompany));

        let page = 1;
        let chargesSaved = 0;
        let casesSaved = 0;
        let companyName: string | null = null;
        let failed = false;

        /* Registered charges (paginated). */
        while (chargesSaved < maxPerCompany && (await state.canContinue(maxItems))) {
            let result;
            try {
                result = await client.getCharges(companyNumber, { page });
            } catch {
                failed = true;
                break;
            }

            companyName = companyName ?? result.companyName;

            if (!result.charges.length) break;

            for (const charge of result.charges) {
                if (chargesSaved >= maxPerCompany) break;
                if (!(await state.canContinue(maxItems))) break;
                chargesSaved += 1;
                const record = mapCharge(
                    charge,
                    result,
                    { company_number: companyNumber, company_name: companyName },
                    chargesSaved,
                );
                const ok = await ctx.pushData(
                    record,
                    `charge:${companyNumber}:${record.charge_code ?? record.position}`,
                );
                if (!ok) return;
            }

            if (!result.hasMore) break;
            page += 1;
            await jitterPause();
        }

        /* Insolvency cases. */
        let cases: Awaited<ReturnType<CompaniesHouseClient['getInsolvency']>> | null = null;
        try {
            cases = await client.getInsolvency(companyNumber);
        } catch {
            failed = true;
        }

        if (cases) {
            companyName = companyName ?? cases.companyName;
            for (const insolvencyCase of cases.cases) {
                if (!(await state.canContinue(maxItems))) break;
                casesSaved += 1;
                const record = mapInsolvencyCase(
                    insolvencyCase,
                    { company_number: companyNumber, company_name: companyName },
                    casesSaved,
                );
                const ok = await ctx.pushData(
                    record,
                    `insolvency:${companyNumber}:${record.case_number ?? record.position}`,
                );
                if (!ok) return;
            }
        }

        if (!chargesSaved && !casesSaved) {
            if (failed) ctx.log.warning(LogMessages.detailsFailed(companyNumber));
            else ctx.log.info(LogMessages.chargesNotFound(companyNumber));
            return;
        }

        ctx.log.info(LogMessages.chargesCompanyDone(companyNumber, chargesSaved, casesSaved));
    });

    ctx.log.info(LogMessages.chargesDone((await state.getTotalPushed()) - startingTotal));
}
