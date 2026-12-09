/**
 * People & Officers — people search across the world's registers. One row per
 * person/company appointment, streamed as each result page is read. This is the
 * lead-gen workhorse: find directors and officers by name, then follow the
 * company link for the full profile.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { OpenCorporatesClient } from '../utils/openCorporatesClient.js';
import { mapOfficer } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runOfficerSearch(
    input: ActorInput,
    client: OpenCorporatesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.officerKeywords ?? []).map((value) => String(value).trim()).filter(Boolean);
    if (!keywords.length) {
        ctx.log.warning(LogMessages.officersSkip);
        return;
    }

    const amount = Math.min(Math.max(input.officerMaxResults ?? 10, 1), 500);
    const startingTotal = await state.getTotalPushed();

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.officersStart(keyword, amount));

        let page = 1;
        let collected = 0;

        while (collected < amount && (await state.canContinue(maxItems))) {
            const result = await client
                .searchOfficers({
                    keyword,
                    jurisdictionCode: input.officerJurisdiction || undefined,
                    status: input.officerStatus,
                    page,
                })
                .catch(() => null);

            if (!result) {
                ctx.log.warning(LogMessages.detailsFailed(keyword));
                break;
            }
            if (!result.items.length) {
                ctx.log.info(LogMessages.officersNoMore(page));
                break;
            }
            ctx.log.info(LogMessages.officersPage(page, result.items.length));

            for (const officer of result.items) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;

                const record = mapOfficer(officer, keyword, collected);
                const dedupeKey = `${record.officer_url ?? record.officer_name ?? ''}|${record.company_url ?? ''}`;
                if (!(await ctx.pushData(record, dedupeKey))) return;
            }

            if (!result.hasMore) break;
            page += 1;
            await jitterPause();
        }
    });

    ctx.log.info(LogMessages.officersDone((await state.getTotalPushed()) - startingTotal));
}
