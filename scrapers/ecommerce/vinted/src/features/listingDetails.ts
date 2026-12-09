import type { ActorInput, RunContext } from '../types.js';
import type { VintedClient } from '../utils/vintedClient.js';
import { mapListingDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveMarket } from '../utils/vintedClient.js';

export async function runListingDetails(
    input: ActorInput,
    client: VintedClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = [...(input.listingUrls ?? []), ...(input.listingIds ?? [])].filter(Boolean);
    if (!targets.length) { ctx.log.warning(LogMessages.detailsSkip); return; }
    const market = resolveMarket(input.country);

    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.getItemDetail(target);
            if (!detail) { ctx.log.warning(LogMessages.detailsMissing(target)); return; }
            const record = mapListingDetail(detail.fields, detail.url, market);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? detail.url}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
