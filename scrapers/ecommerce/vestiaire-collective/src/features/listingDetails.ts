import type { ActorInput, RunContext } from '../types.js';
import type { VestiaireClient } from '../utils/vestiaireClient.js';
import { mapDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runListingDetails(
    input: ActorInput,
    client: VestiaireClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.listingUrls ?? [];
    const ids = input.listingIds ?? [];
    if (!urls.length && !ids.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    ctx.log.info(LogMessages.detailsStart(urls.length + ids.length));

    await mapWithConcurrency(ids, DETAIL_CONCURRENCY, async (id, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.itemDetail(id);
            if (!detail) { ctx.log.warning(LogMessages.detailsMissing(id)); return; }
            const record = mapDetail(detail, detail.url);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `id-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(id));
        }
    });

    await mapWithConcurrency(urls, DETAIL_CONCURRENCY, async (url, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.itemDetail(url);
            if (!detail) { ctx.log.warning(LogMessages.detailsMissing(url)); return; }
            const record = mapDetail(detail, url);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `url-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(url));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
