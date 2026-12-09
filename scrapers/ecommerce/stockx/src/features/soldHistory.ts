import type { ActorInput, RunContext } from '../types.js';
import type { StockXClient } from '../utils/stockxClient.js';
import { mapSoldComp } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/**
 * Sold comps are the last-sale side of each product's market record: the
 * most recent completed transaction, its date, and recent sales volume.
 */
export async function runSoldHistory(
    input: ActorInput,
    client: StockXClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.soldSkip); return; }
    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 500);
    ctx.log.info(`Sold Comps: ${sellers.length} seller(s)/brand(s), up to ${maxSold} comps each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (seller, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.soldStart(seller, maxSold));

        let collected = 0;
        try {
            const result = await client.searchProducts(seller, { limit: maxSold });
            if (!result.listings.length) { ctx.log.warning(LogMessages.soldNotFound(seller)); return; }
            ctx.log.info(LogMessages.soldPage(seller, 1, result.listings.length));

            for (const tile of result.listings.slice(0, maxSold)) {
                if (!(await state.canContinue(maxItems))) return;
                const detail = await client.getProductDetails(tile.url).catch(() => null);
                if (!detail) continue;
                collected += 1;
                const record = mapSoldComp(detail, seller, collected);
                const ok = await ctx.pushData(record, `sold:${seller}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.soldNotFound(seller));
            return;
        }

        ctx.log.info(LogMessages.soldUserDone(seller, collected));
    });
    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
