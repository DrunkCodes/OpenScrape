import type { ActorInput, RunContext } from '../types.js';
import type { CitysearchClient } from '../utils/citysearchClient.js';
import { businessIdFromUrl, toReviewRecord } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runBusinessReviews(
    input: ActorInput,
    client: CitysearchClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.reviewBusinessUrls ?? []).filter(Boolean);
    if (!urls.length) { ctx.log.warning(LogMessages.reviewsSkip); return; }

    const perBusiness = Math.min(Math.max(input.maxReviewsPerBusiness ?? 10, 1), 100);
    ctx.log.info(LogMessages.reviewsStart(urls.length));
    const before = await state.getTotalPushed();

    await mapWithConcurrency(urls, DETAIL_CONCURRENCY, async (url) => {
        let businessId: string | null = businessIdFromUrl(url);
        try {
            const outcome = await client.getReviews(url);
            if (outcome.blocked || outcome.failed) {
                ctx.log.warning(LogMessages.reviewsFailed(url));
                return;
            }
            if (!outcome.reviews.length) {
                ctx.log.warning(LogMessages.reviewsMissing(url));
                return;
            }
            businessId = outcome.businessId ?? businessId;

            let saved = 0;
            for (const review of outcome.reviews) {
                if (saved >= perBusiness) break;
                if (!(await state.canContinue(maxItems))) return;
                saved += 1;
                const record = toReviewRecord(review, {
                    url,
                    businessId,
                    businessName: outcome.businessName,
                    position: saved,
                });
                const ok = await ctx.pushData(record, `review:${record.review_id ?? `${url}#${saved}`}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.reviewsFailed(url));
        }
    });

    ctx.log.info(LogMessages.reviewsDone((await state.getTotalPushed()) - before));
}
