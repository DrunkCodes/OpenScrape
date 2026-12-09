import type { ActorInput, RunContext } from '../types.js';
import type { VintedClient } from '../utils/vintedClient.js';
import { mapSellerProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { extractMemberId } from '../utils/vintedClient.js';

export async function runSellerProfile(
    input: ActorInput,
    client: VintedClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${sellers.length} profile(s)`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (seller) => {
        if (!(await state.canContinue(maxItems))) return;
        const userId = extractMemberId(seller);
        if (!userId) { ctx.log.warning(LogMessages.sellerProfileFailed(seller)); return; }
        ctx.log.info(LogMessages.sellerProfileStart(seller));
        try {
            const profile = await client.getSellerProfile(userId);
            if (!profile) { ctx.log.warning(LogMessages.sellerProfileFailed(seller)); return; }
            const totalListings = await client.getSellerListedCount(userId);
            const record = mapSellerProfile(profile, userId, totalListings);
            const ok = await ctx.pushData(record, `profile:${userId}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(seller));
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
