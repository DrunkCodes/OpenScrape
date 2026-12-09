/**
 * Filings — one row per document a company has filed, newest first, for the
 * companies supplied by link or as `jurisdiction/number`. Capped per company so
 * runtime and cost stay predictable on large registries.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { OpenCorporatesClient } from '../utils/openCorporatesClient.js';
import { mapFiling } from '../utils/mapping.js';
import { COMPANY_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runFilings(
    input: ActorInput,
    client: OpenCorporatesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.filingsSkip);
        return;
    }

    const maxPerCompany = Math.min(Math.max(input.filingsMaxPerCompany ?? 10, 1), 500);
    const startingTotal = await state.getTotalPushed();

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.filingsStart(`${target.jurisdictionCode}/${target.companyNumber}`, maxPerCompany));

        let companyName: string | null = null;
        let page = 1;
        let saved = 0;

        while (saved < maxPerCompany && (await state.canContinue(maxItems))) {
            const result = await client
                .getFilings(target.jurisdictionCode, target.companyNumber, { page })
                .catch(() => null);

            if (!result) {
                ctx.log.warning(LogMessages.detailsFailed(target.companyNumber));
                break;
            }
            companyName = result.companyName ?? companyName;
            if (!result.filings.length) {
                if (saved === 0) ctx.log.info(LogMessages.filingsNotFound(target.companyNumber));
                break;
            }

            const label = companyName ?? target.companyNumber;
            ctx.log.info(LogMessages.filingsPage(label, page, result.filings.length));

            for (const filing of result.filings) {
                if (saved >= maxPerCompany) break;
                if (!(await state.canContinue(maxItems))) break;
                saved += 1;

                const record = mapFiling(
                    filing,
                    {
                        company_name: companyName,
                        company_number: target.companyNumber,
                        jurisdiction_code: target.jurisdictionCode,
                    },
                    saved,
                );
                const key = `${target.jurisdictionCode}/${target.companyNumber}:${record.filing_url ?? `${record.filing_date}|${record.filing_title}`}`;
                if (!(await ctx.pushData(record, key))) return;
            }

            if (!result.hasMore) break;
            page += 1;
            await jitterPause();
        }

        ctx.log.info(LogMessages.filingsCompanyDone(companyName ?? target.companyNumber, saved));
    });

    ctx.log.info(LogMessages.filingsDone((await state.getTotalPushed()) - startingTotal));
}
