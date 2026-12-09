import type { ActorInput, RunContext } from '../types.js';
import type { StockXClient } from '../utils/stockxClient.js';
import { mapProductDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runListingDetails(
    input: ActorInput,
    client: StockXClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.productUrls ?? [];
    const ids = input.productIds ?? [];
    if (!urls.length && !ids.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    const targets = [...ids, ...urls];
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.getProductDetails(target);
            if (!detail) { ctx.log.warning(LogMessages.detailsMissing(target)); return; }
            const record = mapProductDetail(detail, detail.url);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `item-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
