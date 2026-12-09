import type { ActorInput, RunContext } from '../types.js';
import type { GooglePlayClient } from '../utils/googlePlayClient.js';
import { extractAppId } from '../utils/googlePlayClient.js';
import { mapFeaturedReview } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const SORT_NOTE: Record<string, string> = {
    most_helpful: 'most helpful',
    newest: 'newest',
    highest: 'highest rated',
    lowest: 'lowest rated',
};

export async function runAppReviews(
    input: ActorInput,
    client: GooglePlayClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const hl = (input.language ?? 'en').trim() || 'en';
    const gl = (input.country ?? 'US').trim().toUpperCase() || 'US';
    const appIds = [...(input.reviewAppIds ?? []), ...(input.reviewUrls ?? []).map((u) => extractAppId(u.trim()) ?? '')]
        .map((id) => id.trim())
        .filter(Boolean);

    if (!appIds.length) {
        ctx.log.warning(LogMessages.reviewsSkip);
        return;
    }
    const amount = Math.min(Math.max(input.reviewsMaxPerApp ?? 10, 1), 50);
    const sort = input.reviewsSort ?? 'most_helpful';

    await mapWithConcurrency(appIds, SELLER_CONCURRENCY, async (appId, aIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (aIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.reviewsStart(`${appId} (${SORT_NOTE[sort] ?? sort})`, amount));
        let detail;
        try {
            detail = await client.getAppDetails(appId, hl, gl);
        } catch {
            detail = null;
        }
        if (!detail || !detail.featuredReviews.length) {
            ctx.log.warning(LogMessages.detailsMissing(appId));
            return;
        }
        let position = 0;
        for (const review of detail.featuredReviews.slice(0, amount)) {
            if (!(await state.canContinue(maxItems))) break;
            if (!review.text && review.rating == null) continue;
            position += 1;
            const record = mapFeaturedReview(review, appId, detail.url, detail.title, position);
            const ok = await ctx.pushData(record, `review:${appId}:${review.reviewId ?? position}`);
            if (!ok) return;
        }
    });
    ctx.log.info(LogMessages.reviewsDone(await state.getTotalPushed()));
}
