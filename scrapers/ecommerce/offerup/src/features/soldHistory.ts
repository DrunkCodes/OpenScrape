import type { ActorInput, RunContext } from '../types.js';
import type { OfferUpClient } from '../utils/offerupClient.js';
import { mapSoldListing, mapListingDetail } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { extractListingId } from './listingDetails.js';

function isSoldState(listing: Record<string, unknown>): boolean {
    if (listing.isSold === true) return true;
    const state = typeof listing.state === 'string' ? listing.state.toUpperCase() : '';
    return state === 'SOLD';
}

export async function runSoldHistory(
    input: ActorInput,
    client: OfferUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean);
    const listingTargets = [
        ...(input.listingIds ?? []),
        ...(input.listingUrls ?? []),
    ]
        .map((value) => extractListingId(String(value)))
        .filter((id): id is string => Boolean(id));

    if (!sellers.length && !listingTargets.length) {
        ctx.log.warning(LogMessages.soldSkip);
        return;
    }

    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 500);
    if (sellers.length) {
        ctx.log.info(`Sold Comps: ${sellers.length} seller(s), up to ${maxSold} sold items each`);
    }

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.soldStart(sellerId, maxSold));

        // Scan the seller's inventory window and keep the sold-state items.
        const result = await client.getSellerListings(sellerId, maxSold);
        if (result.failed) {
            ctx.log.warning(LogMessages.soldNoneFound(sellerId));
            return;
        }

        const soldListings = result.listings.filter(isSoldState);
        if (!soldListings.length) {
            ctx.log.warning(LogMessages.soldNoneFound(sellerId));
            return;
        }
        ctx.log.info(LogMessages.soldPage(sellerId, soldListings.length));

        let collected = 0;
        for (const listing of soldListings) {
            if (collected >= maxSold) break;
            if (!(await state.canContinue(maxItems))) return;
            collected += 1;
            const record = mapSoldListing(listing, sellerId, collected);
            const ok = await ctx.pushData(record, `sold:${sellerId}:${record.item_id ?? collected}`);
            if (!ok) return;
        }
        ctx.log.info(LogMessages.soldUserDone(sellerId, collected));
    });

    // Sold listing URLs/IDs the user supplied directly
    if (listingTargets.length) {
        await mapWithConcurrency(listingTargets, DETAIL_CONCURRENCY, async (listingId) => {
            if (!(await state.canContinue(maxItems))) return;
            const raw = await client.getListingDetail(listingId);
            if (!raw || !isSoldState(raw)) return;
            const detail = mapListingDetail(raw);
            const record = mapSoldListing(raw, detail.seller_id, 1);
            await ctx.pushData(record, `sold:url:${listingId}`);
        });
    }

    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
