import type { ActorInput, RunContext } from '../types.js';
import type { VintedClient } from '../utils/vintedClient.js';
import { mapWardrobeItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { extractMemberId } from '../utils/vintedClient.js';

export async function runClosetListings(
    input: ActorInput,
    client: VintedClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.closetSkip); return; }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 1000);
    ctx.log.info(`Wardrobe Listings: ${sellers.length} seller(s), up to ${maxListings} items each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (seller, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        const userId = extractMemberId(seller);
        if (!userId) { ctx.log.warning(LogMessages.closetNotFound(seller)); return; }

        ctx.log.info(LogMessages.closetStart(seller, maxListings));

        // Resolve a readable handle once (falls back to the provided value).
        let handle = seller;
        try {
            const profile = await client.getSellerProfile(userId);
            const login = profile?.username;
            if (typeof login === 'string' && login) handle = login;
        } catch { /* keep provided value */ }

        const perPage = 20;
        const maxPages = Math.ceil(maxListings / perPage);
        let collected = 0;

        for (let page = 1; page <= maxPages && collected < maxListings; page++) {
            if (!(await state.canContinue(maxItems))) return;
            const result = await client.getWardrobe(userId, { page, perPage });
            if (!result.items.length) break;
            ctx.log.info(LogMessages.closetPage(handle, page, result.items.length));

            for (const item of result.items) {
                if (collected >= maxListings) break;
                if (!(await state.canContinue(maxItems))) return;
                collected += 1;
                const itemUser = (item.user ?? {}) as Record<string, unknown>;
                const login = typeof itemUser.login === 'string' ? itemUser.login : handle;
                const record = mapWardrobeItem(item, login, collected);
                const ok = await ctx.pushData(record, `closet:${userId}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
            if (!result.hasMore) break;
            await jitterPause();
        }

        ctx.log.info(LogMessages.closetUserDone(handle, collected));
    });

    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
