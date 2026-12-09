import type { ActorInput, RunContext } from '../types.js';
import type { StockXClient } from '../utils/stockxClient.js';
import { mapSellerListing } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerListings(
    input: ActorInput,
    client: StockXClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.sellerListingsSkip); return; }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);
    ctx.log.info(`Seller Listings: ${sellers.length} seller(s)/brand(s), up to ${maxListings} items each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (seller, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.sellerListingsStart(seller, maxListings));

        let collected = 0;
        try {
            const result = await client.getBrandListings(seller, undefined, maxListings);
            if (!result.listings.length) { ctx.log.warning(LogMessages.sellerListingsNotFound(seller)); return; }
            ctx.log.info(LogMessages.sellerListingsPage(seller, 1, result.listings.length));

            for (const tile of result.listings.slice(0, maxListings)) {
                if (!(await state.canContinue(maxItems))) return;
                collected += 1;
                const record = mapSellerListing(tile, seller, collected);
                const ok = await ctx.pushData(record, `seller:${seller}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.sellerListingsNotFound(seller));
            return;
        }

        ctx.log.info(LogMessages.sellerListingsUserDone(seller, collected));
    });
    ctx.log.info(LogMessages.sellerListingsDone(await state.getTotalPushed()));
}
