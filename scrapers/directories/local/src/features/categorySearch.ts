import type { ActorInput, CategorySearchRecord, RunContext } from '../types.js';
import type { LocalClient } from '../utils/localClient.js';
import { mapSearchHit, enrichSearchRow, type SearchHit } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runCategorySearch(
    input: ActorInput,
    client: LocalClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.searchKeywords ?? []).map((k) => k.trim()).filter(Boolean);

    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoTasks);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 100);
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(`Category Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, taskIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (taskIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let hits: SearchHit[] = [];
        try {
            hits = await client.searchSite(keyword);
        } catch {
            ctx.log.warning(LogMessages.searchNoMore());
            return;
        }

        if (!hits.length) { ctx.log.info(LogMessages.searchNoMore()); return; }
        ctx.log.info(LogMessages.searchPage(hits.length));

        const limited = hits.slice(0, amount);
        if (!fetchDetails) {
            let position = 0;
            for (const hit of limited) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const record = mapSearchHit(hit, keyword, position);
                const ok = await ctx.pushData(record, `search:${record.page_url}`);
                if (!ok) return;
            }
            return;
        }

        // Enrich in place: same row, full review summary merged, nothing dropped
        const pending: CategorySearchRecord[] = limited.map((hit, i) => mapSearchHit(hit, keyword, i + 1));
        ctx.log.info(LogMessages.enrichStart(pending.length));
        let enriched = 0;
        await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
            if (!(await state.canContinue(maxItems))) return;
            try {
                const detail = await client.getPageDetail(base.page_url);
                if (detail) {
                    const merged = enrichSearchRow(base, detail);
                    const ok = await ctx.pushData(merged, `search:${base.page_url}`);
                    if (ok) enriched += 1;
                } else {
                    // Enrichment unavailable for this item — still save the card
                    await ctx.pushData(base, `search:${base.page_url}`);
                }
            } catch {
                ctx.log.warning(LogMessages.enrichFailed(base.title ?? base.product_name ?? 'unknown'));
                await ctx.pushData(base, `search:${base.page_url}`);
            }
        });
        ctx.log.info(LogMessages.enrichDone(enriched));
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}
