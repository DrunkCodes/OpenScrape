import type { ActorInput, RunContext } from '../types.js';
import type { VestiaireClient } from '../utils/vestiaireClient.js';
import { mapSoldStats } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSoldHistory(
    input: ActorInput, client: VestiaireClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.soldSkip); return; }
    ctx.log.info(`Sold Comps: sell-through stats for ${sellers.length} seller(s)`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (identity) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.soldStart(identity));
        try {
            const profile = await client.profile(identity);
            if (!profile) { ctx.log.warning(LogMessages.soldFailed(identity)); return; }
            const record = mapSoldStats(profile, identity);
            const ok = await ctx.pushData(record, `sold:${identity}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.soldFailed(identity));
        }
    });
    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
