/**
 * Filing History — one row per filed document, newest first, for the companies
 * the user supplied.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { CompaniesHouseClient } from '../utils/companiesHouseClient.js';
import { mapFiling } from '../utils/mapping.js';
import { COMPANY_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runFilingHistory(
    input: ActorInput,
    client: CompaniesHouseClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.filingsSkip);
        return;
    }

    const maxPerCompany = Math.min(Math.max(input.filingHistoryMaxPerCompany ?? 10, 1), 1000);
    const startingTotal = await state.getTotalPushed();

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (companyNumber, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.filingsStart(companyNumber, maxPerCompany));

        let page = 1;
        let collected = 0;
        let companyName: string | null = null;

        while (collected < maxPerCompany && (await state.canContinue(maxItems))) {
            let result;
            try {
                result = await client.getFilingHistory(companyNumber, { page });
            } catch {
                ctx.log.warning(LogMessages.detailsFailed(companyNumber));
                return;
            }

            companyName = companyName ?? result.companyName;

            if (!result.filings.length) {
                if (page === 1) ctx.log.warning(LogMessages.filingsNotFound(companyNumber));
                break;
            }
            ctx.log.info(LogMessages.filingsPage(companyNumber, page, result.filings.length));

            for (const filing of result.filings) {
                if (collected >= maxPerCompany) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapFiling(
                    filing,
                    { company_number: companyNumber, company_name: companyName },
                    collected,
                );
                const ok = await ctx.pushData(
                    record,
                    `filing:${companyNumber}:${record.filing_date}:${record.filing_type}:${record.position}`,
                );
                if (!ok) return;
            }

            if (!result.hasMore) break;
            page += 1;
            await jitterPause();
        }

        if (collected) ctx.log.info(LogMessages.filingsCompanyDone(companyNumber, collected));
    });

    ctx.log.info(LogMessages.filingsDone((await state.getTotalPushed()) - startingTotal));
}
