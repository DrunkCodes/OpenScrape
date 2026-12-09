import type { ActorInput, RunContext } from '../types.js';
import type { YellowPagesClient } from '../utils/yellowpagesClient.js';
import { businessIdFromUrl, toReviewRecord } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const REVIEWS_PER_PAGE = 10;
const MAX_REVIEW_PAGES = 20;

export async function runBusinessReviews(
    input: ActorInput,
    client: YellowPagesClient,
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
        let saved = 0;
        let businessName: string | null = null;
        let businessId: string | null = businessIdFromUrl(url);

        const maxPages = Math.min(Math.ceil(perBusiness / REVIEWS_PER_PAGE), MAX_REVIEW_PAGES);
        for (let page = 1; page <= maxPages; page += 1) {
            if (!(await state.canContinue(maxItems))) return;
            try {
                const outcome = await client.getReviews(url, page);
                if ((outcome.blocked || outcome.failed) && page === 1) {
                    ctx.log.warning(LogMessages.reviewsFailed(url));
                    return;
                }
                if (!outcome.reviews.length) {
                    if (page === 1) ctx.log.warning(LogMessages.reviewsMissing(url));
                    break;
                }

                businessName = outcome.businessName ?? businessName;
                businessId = outcome.businessId ?? businessId;

                for (const review of outcome.reviews) {
                    if (saved >= perBusiness) break;
                    if (!(await state.canContinue(maxItems))) return;
                    saved += 1;
                    const record = toReviewRecord(review, {
                        url,
                        businessId,
                        businessName,
                        position: saved,
                    });
                    const ok = await ctx.pushData(record, `review:${record.review_id ?? `${url}#${saved}`}`);
                    if (!ok) return;
                }
                if (saved >= perBusiness) break;
                if (outcome.reviews.length < REVIEWS_PER_PAGE) break;
            } catch {
                ctx.log.warning(LogMessages.reviewsFailed(url));
                break;
            }
        }
    });

    ctx.log.info(LogMessages.reviewsDone((await state.getTotalPushed()) - before));
}
