import type { ActorInput, RunContext } from '../types.js';
import type { PoshmarkClient } from '../utils/poshmarkClient.js';
import { mapSoldItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSoldHistory(
    input: ActorInput, client: PoshmarkClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const usernames = input.sellerUsernames ?? [];
    if (!usernames.length) { ctx.log.warning(LogMessages.soldSkip); return; }
    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 500);
    ctx.log.info(`Sold Comps: ${usernames.length} seller(s), up to ${maxSold} sold items each`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (username, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.soldStart(username, maxSold));
        let maxId: string | undefined;
        let collected = 0;
        while (collected < maxSold && (await state.canContinue(maxItems))) {
            const result = await client.getClosetListings(username, { maxId, sold: true });
            if (!result.listings.length) break;
            ctx.log.info(LogMessages.soldPage(username, collected + 1, result.listings.length));
            for (const item of result.listings) {
                if (collected >= maxSold) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSoldItem(item, username, collected);
                const ok = await ctx.pushData(record, `sold:${username}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
            if (!result.moreAvailable || !result.nextMaxId) break;
            maxId = result.nextMaxId;
            await jitterPause();
        }
        ctx.log.info(LogMessages.soldUserDone(username, collected));
    });
    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
