import type { ActorInput, RunContext } from '../types.js';
import type { PoshmarkClient } from '../utils/poshmarkClient.js';
import { mapListingDetailFromState } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runListingDetails(
    input: ActorInput,
    client: PoshmarkClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.listingUrls ?? [];
    const ids = input.listingIds ?? [];
    if (!urls.length && !ids.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    ctx.log.info(LogMessages.detailsStart(urls.length + ids.length));

    await mapWithConcurrency(ids, DETAIL_CONCURRENCY, async (id, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const data = await client.getListingDetail(id);
            if (!data) { ctx.log.warning(LogMessages.detailsMissing(id)); return; }
            // Normalize to the listing-page payload shape when possible
            const record = mapListingDetailFromState(
                data,
                (data.listerData as Record<string, unknown> | undefined) ?? (data.seller as Record<string, unknown> | undefined),
                (data.presentationDetails as Record<string, unknown> | undefined),
                `https://poshmark.com/listing/-${id}`,
            );
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `id-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(id));
        }
    });

    await mapWithConcurrency(urls, DETAIL_CONCURRENCY, async (url, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const stateData = await client.getListingStateData(url);
            if (!stateData) { ctx.log.warning(LogMessages.detailsMissing(url)); return; }
            const { listingDetails, listerData, presentationDetails } = stateData;
            const record = mapListingDetailFromState(listingDetails, listerData, presentationDetails, url);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `url-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(url));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
