import type { ActorInput, RunContext } from '../types.js';
import type { WallapopClient } from '../utils/wallapopClient.js';
import { mapSoldItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/**
 * Sold comps for Wallapop. The marketplace does not expose a public
 * sold-item feed, so this feature ships the closest equivalent: the
 * seller's live catalog with sell/reserve state per item plus the
 * seller's completed-sales counters, so comps and sell-through can be
 * computed from the same rows.
 */
export async function runSoldHistory(
    input: ActorInput, client: WallapopClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const usernames = input.sellerUsernames ?? [];
    if (!usernames.length) { ctx.log.warning(LogMessages.soldSkip); return; }
    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 500);
    ctx.log.info(`Sold Comps: ${usernames.length} seller(s), up to ${maxSold} records each`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (handle, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();

        const userId = await client.resolveUserId(handle);
        if (!userId) { ctx.log.warning(LogMessages.closetNotFound(handle)); return; }

        ctx.log.info(LogMessages.soldStart(handle, maxSold));
        const result = await client.getUserItems(userId);
        // The profile page payload carries the seller's completed-sales counters.
        const profileRecord = await client.getUserProfile(userId);
        const webSlug = profileRecord
            ? (typeof profileRecord.web_slug === 'string' ? profileRecord.web_slug : null)
            : null;
        const page = await client.getUserPagePayload(webSlug, userId);
        const stats = page?.userStats as Record<string, unknown> | undefined;
        const counters = (stats?.counters ?? undefined) as Record<string, unknown> | undefined;
        const itemsSold = firstNum(counters?.sold, counters?.sells);

        let collected = 0;
        for (const item of result.items) {
            if (collected >= maxSold) break;
            if (!(await state.canContinue(maxItems))) break;
            collected += 1;
            const record = mapSoldItem(item, handle, collected, itemsSold);
            const ok = await ctx.pushData(record, `sold:${handle}:${record.item_id ?? collected}`);
            if (!ok) return;
        }
        ctx.log.info(LogMessages.soldUserDone(handle, collected));
    });
    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}

function firstNum(...values: unknown[]): number | null {
    for (const v of values) {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
    }
    return null;
}
