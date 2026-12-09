import type { ActorInput, RunContext } from '../types.js';
import type { PoshmarkClient } from '../utils/poshmarkClient.js';
import { mapClosetItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runClosetListings(
    input: ActorInput, client: PoshmarkClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const usernames = input.sellerUsernames ?? [];
    if (!usernames.length) { ctx.log.warning(LogMessages.closetSkip); return; }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);
    ctx.log.info(`Closet Listings: ${usernames.length} seller(s), up to ${maxListings} items each`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (username, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.closetStart(username, maxListings));
        let maxId: string | undefined;
        let collected = 0;
        while (collected < maxListings && (await state.canContinue(maxItems))) {
            const result = await client.getClosetListings(username, { maxId });
            if (!result.listings.length) break;
            ctx.log.info(LogMessages.closetPage(username, collected + 1, result.listings.length));
            for (const item of result.listings) {
                if (collected >= maxListings) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapClosetItem(item, username, collected);
                const ok = await ctx.pushData(record, `closet:${username}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
            if (!result.moreAvailable || !result.nextMaxId) break;
            maxId = result.nextMaxId;
            await jitterPause();
        }
        ctx.log.info(LogMessages.closetUserDone(username, collected));
    });
    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
