import type { ActorInput, RunContext } from '../types.js';
import type { StockXClient } from '../utils/stockxClient.js';
import { mapBrandProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput,
    client: StockXClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${sellers.length} profile(s)`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (seller) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(seller));
        try {
            const stats = await client.getSellerProfile(seller);
            if (!stats) { ctx.log.warning(LogMessages.sellerProfileFailed(seller)); return; }
            const record = mapBrandProfile(stats, seller);
            const ok = await ctx.pushData(record, `profile:${seller}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(seller));
        }
    });
    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
