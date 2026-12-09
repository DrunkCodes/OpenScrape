import type { ActorInput, RunContext } from '../types.js';
import type { ThredUpClient } from '../utils/thredupClient.js';
import { mapClosetItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runClosetListings(
    input: ActorInput,
    client: ThredUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellerIds = (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean);
    if (!sellerIds.length) { ctx.log.warning(LogMessages.closetSkip); return; }

    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 200);
    ctx.log.info(`Seller Shop Listings: ${sellerIds.length} shop(s), up to ${maxListings} item(s) each`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.closetStart(sellerId, maxListings));

        let result;
        try {
            result = await client.getSellerShopItems(sellerId, { tab: 'all', first: maxListings });
        } catch {
            ctx.log.warning(LogMessages.closetFailed(sellerId));
            return;
        }
        if (!result.shop) {
            ctx.log.warning(LogMessages.closetNotFound(sellerId));
            return;
        }
        if (!result.listings.length) {
            ctx.log.info(LogMessages.closetUserDone(sellerId, 0));
            return;
        }

        let collected = 0;
        for (const item of result.listings) {
            if (collected >= maxListings) break;
            if (!(await state.canContinue(maxItems))) return;
            collected += 1;
            const record = mapClosetItem(item, sellerId, collected, result.totalCount);
            const ok = await ctx.pushData(record, `closet:${sellerId}:${record.item_id ?? collected}`);
            if (!ok) return;
        }
        ctx.log.info(LogMessages.closetUserDone(sellerId, collected));
    });

    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
