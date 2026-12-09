import type { ActorInput, RunContext } from '../types.js';
import type { VestiaireClient } from '../utils/vestiaireClient.js';
import { mapProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput, client: VestiaireClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${sellers.length} profile(s)`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (identity) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(identity));
        try {
            const profile = await client.profile(identity);
            if (!profile) { ctx.log.warning(LogMessages.sellerProfileFailed(identity)); return; }
            const record = mapProfile(profile, identity);
            const ok = await ctx.pushData(record, `profile:${identity}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(identity));
        }
    });
    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
