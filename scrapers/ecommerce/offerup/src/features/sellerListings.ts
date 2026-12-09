import type { ActorInput, RunContext } from '../types.js';
import type { OfferUpClient } from '../utils/offerupClient.js';
import { mapSellerListing } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerListings(
    input: ActorInput,
    client: OfferUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean);
    if (!sellers.length) {
        ctx.log.warning(LogMessages.sellerListingsSkip);
        return;
    }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);
    ctx.log.info(`Seller Listings: ${sellers.length} seller(s), up to ${maxListings} items each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.sellerListingsStart(sellerId, maxListings));

        const result = await client.getSellerListings(sellerId, maxListings);
        if (result.failed) {
            ctx.log.warning(LogMessages.sellerListingsNotFound(sellerId));
            return;
        }
        if (!result.listings.length) {
            ctx.log.warning(LogMessages.sellerListingsNotFound(sellerId));
            return;
        }
        ctx.log.info(LogMessages.sellerListingsPage(sellerId, result.listings.length));

        let collected = 0;
        for (const listing of result.listings) {
            if (collected >= maxListings) break;
            if (!(await state.canContinue(maxItems))) return;
            collected += 1;
            const record = mapSellerListing(listing, sellerId, collected);
            const ok = await ctx.pushData(record, `seller:${sellerId}:${record.item_id ?? collected}`);
            if (!ok) return;
        }
        ctx.log.info(LogMessages.sellerListingsUserDone(sellerId, collected));
    });

    ctx.log.info(LogMessages.sellerListingsDone(await state.getTotalPushed()));
}
