import type { ActorInput, RunContext } from '../types.js';
import type { OfferUpClient } from '../utils/offerupClient.js';
import { mapListingDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Accept a raw id, a full item URL, or any URL containing an id. */
export function extractListingId(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const fromUrl = trimmed.match(/\/item\/detail\/([A-Za-z0-9-]+)/);
    if (fromUrl) return fromUrl[1];
    if (/^[A-Za-z0-9-]{6,}$/.test(trimmed) && !trimmed.includes('/')) return trimmed;
    return null;
}

export async function runListingDetails(
    input: ActorInput,
    client: OfferUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const ids = (input.listingIds ?? []).map(extractListingId).filter((id): id is string => Boolean(id));
    const urls = (input.listingUrls ?? []).map((url) => ({ url, id: extractListingId(url) })).filter((x) => x.id);
    const targets: Array<{ id: string; url: string }> = [
        ...ids.map((id) => ({ id, url: `https://offerup.com/item/detail/${id}` })),
        ...urls.map((x) => ({ id: x.id as string, url: x.url })),
    ];

    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const raw = await client.getListingDetail(target.id);
            if (!raw) {
                ctx.log.warning(LogMessages.detailsMissing(target.url));
                return;
            }
            const record = mapListingDetail(raw);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? target.id}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target.url));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
