import type { ActorInput, RunContext } from '../types.js';
import type { KleinanzeigenClient } from '../utils/kleinanzeigenClient.js';
import { mapClosetCard, mapSellerProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runClosetListings(
    input: ActorInput, client: KleinanzeigenClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellerIds = input.sellerIds ?? [];
    if (!sellerIds.length) { ctx.log.warning(LogMessages.closetSkip); return; }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);
    ctx.log.info(`Closet Listings: ${sellerIds.length} seller(s), up to ${maxListings} items each`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.closetStart(sellerId, maxListings));
        let pageNum = 1;
        let collected = 0;
        while (collected < maxListings && (await state.canContinue(maxItems))) {
            const result = await client.fetchSellerInventory(sellerId, { pageNum });
            if (!result.cards.length) {
                if (pageNum === 1) ctx.log.warning(LogMessages.closetNotFound(sellerId));
                break;
            }
            ctx.log.info(LogMessages.closetPage(sellerId, pageNum, result.cards.length));
            for (const card of result.cards) {
                if (collected >= maxListings) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapClosetCard(card, result.seller?.sellerName ?? sellerId, collected);
                const ok = await ctx.pushData(record, `closet:${sellerId}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
            if (!result.nextPage || result.nextPage <= pageNum) break;
            pageNum = result.nextPage;
            await jitterPause();
        }
        ctx.log.info(LogMessages.closetUserDone(sellerId, collected));
    });
    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}

export async function runSellerProfile(
    input: ActorInput, client: KleinanzeigenClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellerIds = input.sellerIds ?? [];
    if (!sellerIds.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${sellerIds.length} profile(s)`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(sellerId));
        try {
            const inv = await client.fetchSellerInventory(sellerId, { pageNum: 1 });
            const seller = inv.seller;
            if (!seller || (!seller.sellerName && !inv.cards.length)) {
                ctx.log.warning(LogMessages.sellerProfileFailed(sellerId));
                return;
            }
            // Best-effort reputation enrichment; never blocks the profile row
            let reputation: { averageRating: number | null; reviewCount: number | null } | null = null;
            if (seller.sellerId) {
                reputation = await client.fetchSellerReputation(seller.sellerId);
            }
            const record = mapSellerProfile(seller, sellerId, reputation);
            const slot = await state.claimSlot(maxItems, `profile:${sellerId}`);
            if (slot !== 'ok') return;
            const ok = await ctx.pushData(record);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(sellerId));
        }
    });
    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
