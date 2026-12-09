import type { ActorInput, RunContext } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';
import { parseSearchResults } from '../parsers/productSearch.js';
import { createListingRunState, logDebugHtml, pushUniqueListingRecords } from './listingRun.js';
import { fetchListingPage } from '../utils/listingFetch.js';
import { buildWalmartSearchUrl } from '../utils/listingUrls.js';

export async function runProductSearch(
    input: ActorInput,
    client: WalmartHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = (input.country ?? 'US') as 'US' | 'CA';
    const keywords = input.searchKeywords?.length ? input.searchKeywords : [];
    const maxPerKeyword = input.searchMaxResultsPerKeyword ?? 20;
    const maxPages = input.searchMaxPages ?? 1;
    const sort = input.searchSort;
    const collectForReviews = Boolean(input.searchScrapeReviews);
    const reviewsCapPerKeyword = Math.min(
        input.searchReviewsMaxProducts ?? maxPerKeyword,
        maxPerKeyword,
    );

    if (!keywords.length) {
        ctx.log.warning('Product Search enabled but no searchKeywords — skipping');
        return;
    }

    ctx.log.info(`Product Search: ${keywords.length} keyword(s) on ${country}${sort && sort !== 'best_match' ? ` (sort=${sort})` : ''}${collectForReviews ? ' (+ reviews collection)' : ''}`);

    for (const keyword of keywords) {
        const state = createListingRunState();
        let consecutiveFailures = 0;
        let reviewsQueuedForKeyword = 0;

        for (let page = 1; page <= maxPages; page++) {
            if (state.totalPushed >= maxPerKeyword) break;

            const searchUrl = buildWalmartSearchUrl(keyword, page, country, sort);
            ctx.log.info(`Searching "${keyword}" page ${page}`);

            try {
                const { html, $ } = await fetchListingPage(client, searchUrl, country);
                const records = parseSearchResults(html, $, keyword, page, country);
                const remaining = maxPerKeyword - state.totalPushed;
                const batch = records.slice(0, remaining);
                const pushed = await pushUniqueListingRecords(batch, maxPerKeyword, state, ctx);

                if (collectForReviews && ctx.searchReviewTargets) {
                    for (const record of batch) {
                        if (!record.itemId || reviewsQueuedForKeyword >= reviewsCapPerKeyword) break;
                        if (ctx.searchReviewTargets.some((t) => t.itemId === record.itemId)) continue;
                        ctx.searchReviewTargets.push({
                            itemId: record.itemId,
                            keyword: record.keyword,
                            position: record.position,
                            productTitle: record.title,
                            productAverageRating: record.rating,
                            productReviewCount: record.reviewCount,
                        });
                        reviewsQueuedForKeyword += 1;
                    }
                }

                logDebugHtml(ctx, `search-${keyword}-p${page}`, html, pushed);
                ctx.log.info(`  Pushed ${pushed} results for "${keyword}" page ${page} (${state.totalPushed}/${maxPerKeyword} total)`);

                consecutiveFailures = 0;

                if (pushed === 0) {
                    ctx.log.warning(`  No results parsed on page ${page} for "${keyword}" — stopping pagination`);
                    break;
                }

                if (records.length < 8 && page < maxPages) {
                    ctx.log.info(`  Short page (${records.length} parsed) — may be last page`);
                }
            } catch (e: any) {
                consecutiveFailures += 1;
                ctx.log.warning(`Search for "${keyword}" page ${page} failed: ${e.message || e}`);
                if (consecutiveFailures >= 2) break;
            }
        }
    }

    if (collectForReviews && ctx.searchReviewTargets?.length) {
        ctx.log.info(`Product Search: queued ${ctx.searchReviewTargets.length} item(s) for reviews`);
    }

    ctx.log.info('Product Search: completed');
}