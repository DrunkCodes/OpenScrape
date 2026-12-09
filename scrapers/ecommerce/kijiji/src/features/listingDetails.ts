import type { ActorInput, RunContext } from '../types.js';
import { KijijiClient } from '../utils/kijijiClient.js';
import { mapListingDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

function listingUrl(identifier: string): string {
    return /^\d+$/.test(identifier)
        ? `https://www.kijiji.ca/v-t/unknown/${identifier}`
        : identifier;
}

export async function runListingDetails(
    input: ActorInput,
    client: KijijiClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.listingUrls ?? [];
    const ids = input.listingIds ?? [];
    if (!urls.length && !ids.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    ctx.log.info(LogMessages.detailsStart(urls.length + ids.length));

    const targets: { identifier: string; url: string }[] = [
        ...urls.map((u) => ({ identifier: KijijiClient.extractListingId(u) ?? u, url: u })),
        ...ids.map((i) => ({ identifier: KijijiClient.extractListingId(i) ?? i, url: listingUrl(i) })),
    ];

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const data = await client.getListingDetail(target.identifier);
            if (!data) { ctx.log.warning(LogMessages.detailsMissing(target.identifier)); return; }
            const record = mapListingDetail(data, target.url);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `id-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target.identifier));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
