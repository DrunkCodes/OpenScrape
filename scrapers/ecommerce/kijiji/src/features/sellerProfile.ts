import type { ActorInput, RunContext } from '../types.js';
import { KijijiClient } from '../utils/kijijiClient.js';
import { mapSellerProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput, client: KijijiClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellers = (input.sellerUsernames ?? []).map((u) => KijijiClient.extractSellerId(u) ?? u);
    if (!sellers.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${sellers.length} profile(s)`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(sellerId));
        try {
            const data = await client.getSellerProfile(sellerId);
            if (!data) { ctx.log.warning(LogMessages.sellerProfileFailed(sellerId)); return; }
            // Review summary is optional context; failure never blocks the profile.
            const reviews = await client.getSellerReviews(sellerId);
            const record = mapSellerProfile(data, reviews, sellerId);
            const ok = await ctx.pushData(record, `profile:${sellerId}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(sellerId));
        }
    });
    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
