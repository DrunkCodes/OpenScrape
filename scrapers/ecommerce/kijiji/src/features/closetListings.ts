import type { ActorInput, RunContext } from '../types.js';
import { KijijiClient } from '../utils/kijijiClient.js';
import { mapSellerListing } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const PAGE_SIZE = 30;

export async function runClosetListings(
    input: ActorInput, client: KijijiClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellers = (input.sellerUsernames ?? []).map((u) => KijijiClient.extractSellerId(u) ?? u);
    if (!sellers.length) { ctx.log.warning(LogMessages.closetSkip); return; }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);
    ctx.log.info(`Seller Inventory: ${sellers.length} seller(s), up to ${maxListings} items each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.closetStart(sellerId, maxListings));
        let offset = 0;
        let collected = 0;
        while (collected < maxListings && (await state.canContinue(maxItems))) {
            let listings: Record<string, unknown>[];
            try {
                listings = await client.getSellerListings(sellerId, Math.min(PAGE_SIZE, maxListings - collected), offset);
            } catch {
                ctx.log.warning(LogMessages.closetNotFound(sellerId));
                return;
            }
            if (!listings.length) break;
            ctx.log.info(LogMessages.closetPage(sellerId, offset + 1, listings.length));
            for (const item of listings) {
                if (collected >= maxListings) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSellerListing(item, sellerId, collected);
                const ok = await ctx.pushData(record, `closet:${sellerId}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
            if (listings.length < Math.min(PAGE_SIZE, maxListings - collected)) break;
            offset += listings.length;
            await jitterPause();
        }
        ctx.log.info(LogMessages.closetUserDone(sellerId, collected));
    });
    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
