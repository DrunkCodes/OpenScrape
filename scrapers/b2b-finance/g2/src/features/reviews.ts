import type { NormalizedInput, RunContext } from '../types.js';
import type { G2Client } from '../utils/g2Client.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { G2_BASE, mapReview, slugFromProductRef } from '../utils/mapping.js';
import { collectStructuredReviews, extractProductDetail } from '../utils/parse.js';
import { jitterPause, REVIEW_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

export async function runReviews(
    input: NormalizedInput,
    client: G2Client,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    if (!input.reviewProducts.length) {
        ctx.log.warning(LogMessages.reviewsSkip);
        return;
    }

    // Reviews for different products are independent, so they fan out a little.
    await mapWithConcurrency(input.reviewProducts, REVIEW_CONCURRENCY, async (ref) => {
        if (!(await state.canContinue(maxItems))) return;

        const slug = slugFromProductRef(ref);
        if (!slug) return;

        const max = input.maxReviewsPerProduct;
        ctx.log.info(LogMessages.reviewsStart(slug, max));
        await jitterPause();

        const page = await client.get(`${G2_BASE}/products/${encodeURIComponent(slug)}/reviews`);
        if (!page.ok || !page.body) {
            ctx.log.warning(LogMessages.reviewsFailed(slug));
            return;
        }

        const raw = collectStructuredReviews(page.body);
        if (!raw.length) {
            ctx.log.warning(LogMessages.reviewsMissing(slug));
            return;
        }

        // Product name from the page itself makes the rows self-describing.
        const detail = extractProductDetail(page.body);
        const productName = typeof detail?.name === 'string' ? detail.name : null;

        let pushed = 0;
        for (let i = 0; i < raw.length && pushed < max; i++) {
            if (!(await state.canContinue(maxItems))) return;

            const record = mapReview(raw[i], { slug, productName, position: i + 1 });
            if (!record.title && !record.body) continue;

            const canContinue = await ctx.pushData(record, `review:${slug}:${record.review_id ?? i}`);
            if (canContinue === false) return;
            pushed += 1;
        }

        if (pushed === 0) ctx.log.warning(LogMessages.reviewsMissing(slug));
        else ctx.log.info(LogMessages.reviewsDone(pushed));
    });
}
