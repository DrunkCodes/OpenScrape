import type { ActorInput, RunContext } from '../types.js';
import type { WallapopClient } from '../utils/wallapopClient.js';
import { mapClosetItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runClosetListings(
    input: ActorInput, client: WallapopClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const usernames = input.sellerUsernames ?? [];
    if (!usernames.length) { ctx.log.warning(LogMessages.closetSkip); return; }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);
    ctx.log.info(`Closet Listings: ${usernames.length} seller(s), up to ${maxListings} items each`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (handle, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();

        const userId = await client.resolveUserId(handle);
        if (!userId) { ctx.log.warning(LogMessages.closetNotFound(handle)); return; }

        ctx.log.info(LogMessages.closetStart(handle, maxListings));
        const result = await client.getUserItems(userId);
        let collected = 0;
        for (const item of result.items) {
            if (collected >= maxListings) break;
            if (!(await state.canContinue(maxItems))) break;
            collected += 1;
            const record = mapClosetItem(item, handle, collected);
            const ok = await ctx.pushData(record, `closet:${handle}:${record.item_id ?? collected}`);
            if (!ok) return;
        }
        ctx.log.info(LogMessages.closetUserDone(handle, collected));
    });
    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
