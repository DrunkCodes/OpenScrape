import type { ActorInput, RunContext } from '../types.js';
import type { KleinanzeigenClient } from '../utils/kleinanzeigenClient.js';
import { mapDetailRecord } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Accept listing IDs (bare digits) or full listing URLs. */
function toListingUrl(identifier: string): string {
    if (/^https?:\/\//i.test(identifier)) return identifier;
    return `https://www.kleinanzeigen.de/s-anzeige/${encodeURIComponent(identifier)}/${identifier}`;
}

export async function runListingDetails(
    input: ActorInput,
    client: KleinanzeigenClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.listingUrls ?? []).map((u) => u.trim()).filter(Boolean);
    const ids = (input.listingIds ?? []).map((i) => i.trim()).filter(Boolean);
    if (!urls.length && !ids.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    ctx.log.info(LogMessages.detailsStart(urls.length + ids.length));

    const targets = [...urls, ...ids.map(toListingUrl)];

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.fetchListingDetail(target);
            if (!detail) { ctx.log.warning(LogMessages.detailsMissing(target)); return; }
            const record = mapDetailRecord(detail, target);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `t-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
