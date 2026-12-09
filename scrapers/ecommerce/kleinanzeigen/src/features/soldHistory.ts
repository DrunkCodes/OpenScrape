import type { ActorInput, RunContext } from '../types.js';
import type { KleinanzeigenClient } from '../utils/kleinanzeigenClient.js';
import { mapSoldFromCloset } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/**
 * Sold item comps.
 *
 * The marketplace does not expose a per-seller completed-sales feed. The
 * closest public equivalent is the seller's live inventory snapshot: sold
 * listings are removed from it quickly. This feature therefore snapshots
 * the seller's current ads with `is_sold` status preserved per row, giving
 * a sell-through view of what is moving for that seller.
 */
export async function runSoldHistory(
    input: ActorInput, client: KleinanzeigenClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellerIds = input.sellerIds ?? [];
    if (!sellerIds.length) { ctx.log.warning(LogMessages.soldSkip); return; }
    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 500);
    ctx.log.info(`Sold Comps: ${sellerIds.length} seller(s), up to ${maxSold} items each`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.soldStart(sellerId, maxSold));
        let pageNum = 1;
        let collected = 0;
        while (collected < maxSold && (await state.canContinue(maxItems))) {
            const result = await client.fetchSellerInventory(sellerId, { pageNum });
            if (!result.cards.length) {
                if (pageNum === 1) ctx.log.warning(LogMessages.closetNotFound(sellerId));
                break;
            }
            ctx.log.info(LogMessages.soldPage(sellerId, pageNum, result.cards.length));
            for (const card of result.cards) {
                if (collected >= maxSold) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSoldFromCloset(
                    card,
                    result.seller?.sellerName ?? sellerId,
                    collected,
                    card.isSold ? card.postedText : null,
                );
                const ok = await ctx.pushData(record, `sold:${sellerId}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
            if (!result.nextPage || result.nextPage <= pageNum) break;
            pageNum = result.nextPage;
            await jitterPause();
        }
        ctx.log.info(LogMessages.soldUserDone(sellerId, collected));
    });
    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
