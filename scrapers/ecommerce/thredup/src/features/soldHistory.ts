import type { ActorInput, RunContext } from '../types.js';
import type { ThredUpClient } from '../utils/thredupClient.js';
import { mapSoldItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSoldHistory(
    input: ActorInput,
    client: ThredUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellerIds = (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean);
    if (!sellerIds.length) { ctx.log.warning(LogMessages.soldSkip); return; }

    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 200);
    ctx.log.info(`Sold Comps: ${sellerIds.length} shop(s), up to ${maxSold} completed listing(s) each`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.soldStart(sellerId, maxSold));

        let result;
        try {
            result = await client.getSellerShopItems(sellerId, { tab: 'sold', first: maxSold });
        } catch {
            ctx.log.warning(LogMessages.soldFailed(sellerId));
            return;
        }
        if (!result.shop) {
            ctx.log.warning(LogMessages.soldNotFound(sellerId));
            return;
        }

        let collected = 0;
        for (const item of result.listings) {
            if (collected >= maxSold) break;
            if (!(await state.canContinue(maxItems))) return;
            collected += 1;
            const record = mapSoldItem(item, sellerId, collected, result.totalCount);
            const ok = await ctx.pushData(record, `sold:${sellerId}:${record.item_id ?? collected}`);
            if (!ok) return;
        }

        if (!collected) ctx.log.info(LogMessages.soldArchiveEmpty(sellerId));
        ctx.log.info(LogMessages.soldUserDone(sellerId, collected));
    });

    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
