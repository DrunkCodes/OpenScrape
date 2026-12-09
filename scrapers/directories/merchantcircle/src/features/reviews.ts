import type { ActorInput, RunContext } from '../types.js';
import type { MerchantCircleClient } from '../utils/merchantcircleClient.js';
import { mapReview } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runReviews(
    input: ActorInput,
    client: MerchantCircleClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = ((input.reviewBusinessUrls?.length ? input.reviewBusinessUrls : input.businessUrls) ?? [])
        .map((u) => u.trim())
        .filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.reviewsSkip);
        return;
    }
    const maxPer = Math.min(Math.max(input.reviewsMaxPerBusiness ?? 20, 1), 100);
    ctx.log.info(LogMessages.reviewsStart(urls.length));

    let saved = 0;
    await mapWithConcurrency(urls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const { profile, reviews } = await client.getBusinessReviews(url, maxPer);
            if (!reviews.length) {
                ctx.log.warning(LogMessages.reviewsMissing(url));
                return;
            }
            const business = {
                business_id: profile?.business_id ?? null,
                business_url: profile?.business_url ?? url.split('#')[0].split('?')[0],
                business_name: profile?.business_name ?? null,
            };
            let position = 0;
            for (const item of reviews) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const ok = await ctx.pushData(
                    mapReview(item, business, position),
                    `review:${business.business_id ?? business.business_url}:${position}:${item.reviewer_name ?? ''}`,
                );
                if (!ok) return;
                saved += 1;
            }
        } catch {
            ctx.log.warning(LogMessages.reviewsFailed(url));
        }
    });
    ctx.log.info(LogMessages.reviewsDone(saved));
}
