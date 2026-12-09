import type { ActorInput, RunContext } from '../types.js';
import { KijijiClient } from '../utils/kijijiClient.js';
import { mapSoldItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const PAGE_SIZE = 30;

/**
 * Sold Item Comps — the closest equivalent this marketplace offers.
 * Sellers curate their public inventory; ads leave the feed once ended,
 * removed, or sold, so comps are assembled from the seller's ended/removed
 * listings plus active listings still carrying sold/ended statuses. Outcome
 * language only — disclosed in the README.
 */
export async function runSoldHistory(
    input: ActorInput, client: KijijiClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellers = (input.sellerUsernames ?? []).map((u) => KijijiClient.extractSellerId(u) ?? u);
    if (!sellers.length) { ctx.log.warning(LogMessages.soldSkip); return; }
    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 500);
    ctx.log.info(`Sold Comps: ${sellers.length} seller(s), up to ${maxSold} item(s) each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (sellerId, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.soldStart(sellerId, maxSold));
        let offset = 0;
        let collected = 0;
        while (collected < maxSold && (await state.canContinue(maxItems))) {
            let listings: Record<string, unknown>[];
            try {
                listings = await client.getSellerListings(sellerId, Math.min(PAGE_SIZE, maxSold - collected), offset);
            } catch {
                ctx.log.warning(LogMessages.sellerProfileFailed(sellerId));
                return;
            }
            if (!listings.length) break;
            ctx.log.info(LogMessages.soldPage(sellerId, offset + 1, listings.length));
            for (const item of listings) {
                if (collected >= maxSold) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSoldItem(item, sellerId, collected);
                const ok = await ctx.pushData(record, `sold:${sellerId}:${record.item_id ?? collected}`);
                if (!ok) return;
            }
            if (listings.length < Math.min(PAGE_SIZE, maxSold - collected)) break;
            offset += listings.length;
            await jitterPause();
        }
        ctx.log.info(LogMessages.soldUserDone(sellerId, collected));
    });
    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
