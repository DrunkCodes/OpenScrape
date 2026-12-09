import type { ActorInput, RunContext } from '../types.js';
import type { LeboncoinClient } from '../utils/leboncoinClient.js';
import { mapListingDetail, s } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Numeric ad IDs are 9–10 digits; URLs contain /ad/<category>/<id>. */
function extractAdId(target: string): string | null {
    const cleaned = target.trim();
    const fromUrl = cleaned.match(/\/ad\/[a-z0-9_]+\/(\d+)/i);
    if (fromUrl) return fromUrl[1];
    if (/^\d{6,12}$/.test(cleaned)) return cleaned;
    return null;
}

export async function runListingDetails(
    input: ActorInput,
    client: LeboncoinClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.listingUrls ?? [];
    const ids = input.listingIds ?? [];
    if (!urls.length && !ids.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    const targets = [...urls, ...ids]
        .map((t) => extractAdId(t))
        .filter((t): t is string => !!t);

    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (adId, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const ad = await client.getAdDetail(adId);
            if (!ad) { ctx.log.warning(LogMessages.detailsMissing(adId)); return; }
            const detailUrl = s(ad.url) ?? `https://www.leboncoin.fr/ad/recherche/${adId}`;
            const record = mapListingDetail(ad, detailUrl);
            const ok = await ctx.pushData(record, `detail:${record.ad_id ?? `t-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(adId));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
