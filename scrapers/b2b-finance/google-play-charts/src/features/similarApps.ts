import type { ActorInput, RunContext } from '../types.js';
import type { GooglePlayClient } from '../utils/googlePlayClient.js';
import { extractAppId } from '../utils/googlePlayClient.js';
import { mapSearchCard } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSimilarApps(
    input: ActorInput,
    client: GooglePlayClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const hl = (input.language ?? 'en').trim() || 'en';
    const gl = (input.country ?? 'US').trim().toUpperCase() || 'US';
    const appIds = [...(input.similarAppIds ?? []), ...(input.similarAppUrls ?? []).map((u) => extractAppId(u.trim()) ?? '')]
        .map((id) => id.trim())
        .filter(Boolean);

    if (!appIds.length) {
        ctx.log.warning(LogMessages.similarSkip);
        return;
    }
    const amount = Math.min(Math.max(input.similarMaxResults ?? 10, 1), 100);

    await mapWithConcurrency(appIds, SELLER_CONCURRENCY, async (appId, aIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (aIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.similarStart(appId, amount));
        let detail;
        try {
            detail = await client.getAppDetails(appId, hl, gl);
        } catch {
            detail = null;
        }
        if (!detail || !detail.similarAppIds.length) {
            ctx.log.warning(LogMessages.detailsMissing(appId));
            return;
        }
        const targets = detail.similarAppIds.slice(0, amount);
        await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (similarId, index) => {
            if (!(await state.canContinue(maxItems))) return;
            const position = index + 1;
            let similarDetail;
            try {
                similarDetail = await client.getAppDetails(similarId, hl, gl);
            } catch {
                return;
            }
            if (!similarDetail) return;
            const base = mapSearchCard({
                appId: similarId,
                title: similarDetail.title,
                developer: similarDetail.developer,
                iconUrl: similarDetail.iconUrl,
                rating: similarDetail.rating,
                ratingsCountText: null,
                installsText: similarDetail.installsText,
                priceText: similarDetail.priceText,
                contentRating: similarDetail.contentRating,
            }, position);
            const ok = await ctx.pushData({
                ...base,
                featureType: 'similar_apps' as const,
                similarToAppId: appId,
                scrapedAt: base.scrapedAt,
                url: base.url,
            }, `similar:${appId}:${similarId}`);
            if (!ok) return;
        });
    });
    ctx.log.info(LogMessages.similarDone(await state.getTotalPushed()));
}
