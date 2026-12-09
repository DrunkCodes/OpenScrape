import type { ActorInput, RunContext } from '../types.js';
import type { AmazonHttpClient } from '../utils/httpClient.js';
import { parseAsinList } from '../utils/parsing.js';
import { isSignInPage } from '../utils/html.js';
import { buildReviewsUrl, hasNextReviewsPage, parseReviewsPage } from '../parsers/productReviews.js';

export async function runProductReviews(
    input: ActorInput,
    client: AmazonHttpClient,
    ctx: RunContext,
): Promise<void> {
    const asins = input.reviewsAsins?.length
        ? parseAsinList(input.reviewsAsins)
        : parseAsinList(input.reviewsAsin);

    if (!asins.length) {
        ctx.log.warning('Product Reviews enabled but no valid ASINs — skipping');
        return;
    }

    const country = input.reviewsCountry ?? 'US';
    const amount = Math.min(Math.max(input.reviewsAmount ?? 10, 1), 500);
    const options = {
        sortBy: input.reviewsSortBy,
        starRating: input.reviewsStarRating,
        verifiedPurchasesOnly: input.reviewsVerifiedPurchasesOnly,
    };

    let total = 0;

    for (const asin of asins) {
        ctx.log.info(`Product Reviews: ${asin} on ${country}, target ${amount} reviews`);

        const collected: ReturnType<typeof parseReviewsPage> = [];
        let page = 1;

        while (collected.length < amount) {
            const url = buildReviewsUrl(asin, country, page, options);
            ctx.log.info(`Fetching reviews page ${page} for ${asin}`);

            const { html, $ } = await client.fetchCheerio(url, {
                country,
                waitSelector: '[data-hook="review"], [data-hook="reviewTitle"], #productTitle',
            });

            const pageReviews = parseReviewsPage(html, $, asin, country, url);
            if (isSignInPage(html)) {
                ctx.log.warning(`Product Reviews for ${asin}: Amazon sign-in wall — try a different proxy session`);
                break;
            }
            if (!pageReviews.length) break;

            collected.push(...pageReviews);
            if (!hasNextReviewsPage(html, page) || collected.length >= amount) break;
            page += 1;
        }

        for (const review of collected.slice(0, amount)) {
            await ctx.pushData(review);
            total += 1;
        }

        ctx.log.info(`Product Reviews ${asin}: pushed ${Math.min(collected.length, amount)} record(s)`);
    }

    ctx.log.info(`Product Reviews total: ${total} record(s)`);
}
