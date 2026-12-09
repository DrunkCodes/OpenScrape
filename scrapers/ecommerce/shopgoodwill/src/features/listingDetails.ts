import type { RunContext } from '../types.js';
import type { SgwClient } from '../client/sgwClient.js';
import { getItemDetail, type ItemDetailRaw } from '../client/api/items.js';
import { enrichWithDetail, normalizeSearchItem } from '../client/normalize.js';
import { LogMessages } from '../utils/actorLog.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/** Accept bare numeric IDs or full item URLs. */
function extractItemId(target: string): string | null {
    const trimmed = target.trim();
    if (/^\d{4,}$/.test(trimmed)) return trimmed;
    const match = trimmed.match(/\/item\/(\d+)/i);
    return match?.[1] ?? null;
}

export async function runListingDetails(
    listingTargets: string[],
    client: SgwClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    if (!listingTargets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    ctx.log.info(LogMessages.detailsStart(listingTargets.length));

    await mapWithConcurrency(listingTargets, DETAIL_CONCURRENCY, async (target) => {
        if (!(await state.canContinue(maxItems))) return;

        const itemId = extractItemId(target);
        if (!itemId) {
            ctx.log.warning(LogMessages.detailsMissing(target));
            return;
        }

        try {
            const detail: ItemDetailRaw = await getItemDetail(client, Number(itemId));
            const base = normalizeSearchItem(detail as never, 'listing_details', 0, true);
            const record = enrichWithDetail(base, detail);
            await ctx.pushData(record, `details:${itemId}`);
        } catch (e) {
            ctx.log.warning(`${LogMessages.detailsFailed(itemId)} (${safeErrorMessage(e)})`);
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
