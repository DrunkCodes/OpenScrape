import type { ActorInput, FeedbackRatingFilter, RunContext } from '../types.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import {
    buildSellerFeedbackUrl,
    FEEDBACK_WAIT_SELECTOR,
    hasNextFeedbackPage,
    parseSellerFeedbackPage,
} from '../parsers/sellerFeedback.js';

export async function runSellerFeedback(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) {
        ctx.log.warning('Seller Feedback enabled but no usernames — skipping');
        return;
    }

    const country = input.feedbackCountry ?? 'US';
    const amount = Math.min(Math.max(input.feedbackMaxPerSeller ?? 10, 1), 100);
    const startPage = Math.max(1, input.feedbackPage ?? 1);
    const maxPages = Math.max(1, input.feedbackMaxPages ?? 5);
    const options = {
        period: input.feedbackPeriod ?? 'all',
        ratingFilter: (input.feedbackFilterRating ?? 'all') as FeedbackRatingFilter,
        productId: input.feedbackProductId,
    };

    let totalPushed = 0;

    for (const seller of sellers) {
        ctx.log.info(`Seller Feedback: ${seller} on ${country}, target ${amount} entries`);

        const collected: ReturnType<typeof parseSellerFeedbackPage> = [];
        let page = startPage;
        const endPage = startPage + maxPages - 1;

        while (collected.length < amount && page <= endPage) {
            const url = buildSellerFeedbackUrl(seller, country, page, options);
            ctx.log.info(`Fetching feedback page ${page} for ${seller}: ${url}`);

            const { html, $ } = await client.fetchCheerio(url, {
                country,
                waitSelector: FEEDBACK_WAIT_SELECTOR,
            });

            const pageFeedback = parseSellerFeedbackPage(html, $, seller, country, url);
            if (!pageFeedback.length) {
                ctx.log.info(`No more feedback on page ${page} for ${seller}`);
                break;
            }

            collected.push(...pageFeedback);
            if (!hasNextFeedbackPage(html, page) || collected.length >= amount) break;
            page += 1;
        }

        for (const record of collected.slice(0, amount)) {
            const canContinue = await ctx.pushData(record);
            if (!canContinue) {
                ctx.log.info(`Seller Feedback total: ${totalPushed} record(s) (spending limit reached)`);
                return;
            }
            totalPushed += 1;
        }

        ctx.log.info(`Seller Feedback ${seller}: pushed ${Math.min(collected.length, amount)} record(s)`);
    }

    ctx.log.info(`Seller Feedback total: ${totalPushed} record(s)`);
}
