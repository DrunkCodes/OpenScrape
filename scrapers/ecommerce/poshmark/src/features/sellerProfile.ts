import type { ActorInput, RunContext } from '../types.js';
import type { PoshmarkClient } from '../utils/poshmarkClient.js';
import { mapUserProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput, client: PoshmarkClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const usernames = input.sellerUsernames ?? [];
    if (!usernames.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${usernames.length} profile(s)`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (username) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(username));
        try {
            const data = await client.getUserProfile(username);
            if (!data) { ctx.log.warning(LogMessages.sellerProfileFailed(username)); return; }
            const record = mapUserProfile(data, username);
            const ok = await ctx.pushData(record, `profile:${username}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(username));
        }
    });
    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
