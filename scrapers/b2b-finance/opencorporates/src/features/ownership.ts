/**
 * Ownership & Control — one row per published control record for the companies
 * supplied by link or as `jurisdiction/number`: who owns or controls the entity,
 * the mechanisms behind that control, nationality/residence where published, and
 * the ownership percentages. Each row is enriched with the record's own detail
 * view, falling back to the summary when that view is unavailable.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { OpenCorporatesClient } from '../utils/openCorporatesClient.js';
import { mapOwnership, statementIdFromInput } from '../utils/mapping.js';
import { loadStatementDetail } from '../utils/companyEnrichment.js';
import { COMPANY_CONCURRENCY, DETAIL_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveCompanyTargets } from '../normalizeInput.js';

export async function runOwnership(
    input: ActorInput,
    client: OpenCorporatesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = resolveCompanyTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.ownershipSkip);
        return;
    }

    const maxPerCompany = Math.min(Math.max(input.ownershipMaxPerCompany ?? 10, 1), 500);
    const startingTotal = await state.getTotalPushed();

    await mapWithConcurrency(targets, COMPANY_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();

        const found = await client
            .getControlStatements(target.jurisdictionCode, target.companyNumber, { max: maxPerCompany })
            .catch(() => null);

        if (!found || !found.statements.length) {
            ctx.log.info(LogMessages.ownershipNotFound(target.companyNumber));
            return;
        }

        ctx.log.info(LogMessages.ownershipStart(`${target.jurisdictionCode}/${target.companyNumber}`, maxPerCompany));
        const identity = {
            company_name: found.companyName,
            company_number: target.companyNumber,
            jurisdiction_code: target.jurisdictionCode,
        };
        const label = found.companyName ?? target.companyNumber;
        let saved = 0;

        await mapWithConcurrency(found.statements, DETAIL_CONCURRENCY, async (statement, statementIndex) => {
            if (!(await state.canContinue(maxItems))) return;
            saved += 1;

            const statementId = statementIdFromInput(statement.statement_url ?? '');
            const detail = statementId ? await loadStatementDetail(client, statementId) : null;
            const record = mapOwnership(statement, detail, identity, statementIndex + 1);

            const key =
                statementId ??
                `${target.jurisdictionCode}/${target.companyNumber}:${statement.statement_date ?? ''}|${statement.description ?? ''}`;
            if (!(await ctx.pushData(record, `ownership:${key}`))) return;
        });

        ctx.log.info(LogMessages.ownershipCompanyDone(label, saved));
    });

    ctx.log.info(LogMessages.ownershipDone((await state.getTotalPushed()) - startingTotal));
}
