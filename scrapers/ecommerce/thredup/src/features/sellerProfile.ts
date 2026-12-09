import type { ActorInput, RunContext } from '../types.js';
import type { ThredUpClient } from '../utils/thredupClient.js';
import { mapSellerProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput,
    client: ThredUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellerIds = (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean);
    if (!sellerIds.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }

    ctx.log.info(`Seller Profile: fetching ${sellerIds.length} shop profile(s)`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(sellerId));
        try {
            const profile = await client.getSellerProfile(sellerId);
            if (!profile) { ctx.log.warning(LogMessages.sellerProfileFailed(sellerId)); return; }
            const record = mapSellerProfile(profile.shop, sellerId, profile.inventoryCount, profile.soldCount);
            const ok = await ctx.pushData(record, `profile:${sellerId}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(sellerId));
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
