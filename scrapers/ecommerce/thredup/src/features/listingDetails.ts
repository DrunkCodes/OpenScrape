import type { ActorInput, RunContext } from '../types.js';
import type { ThredUpClient } from '../utils/thredupClient.js';
import { mapListingDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** An item number is the trailing numeric segment of a product link. */
export function itemNumberFromUrl(url: string): string | null {
    const match = url.match(/\/(\d{5,})(?:[/?#]|$)/);
    return match ? match[1] : null;
}

export async function runListingDetails(
    input: ActorInput,
    client: ThredUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const fromIds = (input.listingIds ?? [])
        .map((id) => String(id).trim())
        .filter((id) => /^\d{5,}$/.test(id));
    const fromUrls = (input.listingUrls ?? [])
        .map((url) => itemNumberFromUrl(url))
        .filter((id): id is string => !!id);
    const targets = [...new Set([...fromIds, ...fromUrls])];

    if (!targets.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (itemNumber, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.getListingDetail(itemNumber);
            if (!detail) {
                ctx.log.warning(LogMessages.detailsMissing(itemNumber));
                return;
            }
            const record = mapListingDetail(detail);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `item-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(itemNumber));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
