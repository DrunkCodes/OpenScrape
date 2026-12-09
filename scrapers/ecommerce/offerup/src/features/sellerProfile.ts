import type { ActorInput, RunContext } from '../types.js';
import type { OfferUpClient } from '../utils/offerupClient.js';
import { mapSellerProfile, mapSellerProfileFallback } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput,
    client: OfferUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean);
    if (!sellers.length) {
        ctx.log.warning(LogMessages.sellerProfileSkip);
        return;
    }
    ctx.log.info(`Seller Profile: fetching ${sellers.length} profile(s)`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(sellerId));
        try {
            const [profile, inventory] = await Promise.all([
                client.getSellerProfile(sellerId),
                client.getSellerListings(sellerId, 50),
            ]);
            const inventoryCount = inventory.failed ? null : inventory.listings.length;
            const hasMore = inventory.pageCursor ? true : null;
            const record = profile
                ? mapSellerProfile(profile, sellerId, inventoryCount, hasMore)
                : mapSellerProfileFallback(sellerId, inventoryCount);
            const ok = await ctx.pushData(record, `profile:${sellerId}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(sellerId));
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
