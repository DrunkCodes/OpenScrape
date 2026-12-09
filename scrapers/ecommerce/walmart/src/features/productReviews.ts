import type { ActorInput, ReviewRecord, RunContext, SearchReviewTarget } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';
import { parseProductReviewsPage } from '../parsers/productReviews.js';
import { buildProductUrl, buildReviewsPageUrl } from '../utils/listingUrls.js';

function interItemDelay(): Promise<void> {
    const ms = 1200 + Math.random() * 1800;
    return new Promise((r) => setTimeout(r, ms));
}

function isBlockedShell(html: string): boolean {
    if (!html.includes('__NEXT_DATA__')) return true;
    const title = html.match(/<title[^>]*>([^<]+)/i)?.[1] ?? '';
    return /robot or human/i.test(title);
}

function buildReviewTargets(input: ActorInput, ctx: RunContext): SearchReviewTarget[] {
    const byId = new Map<string, SearchReviewTarget>();

    for (const rawId of input.reviewItemIds ?? []) {
        const itemId = String(rawId).trim();
        if (!itemId) continue;
        byId.set(itemId, { itemId });
    }

    if (input.searchScrapeReviews) {
        for (const target of ctx.searchReviewTargets ?? []) {
            const existing = byId.get(target.itemId);
            byId.set(target.itemId, existing ? { ...existing, ...target } : target);
        }
    }

    return [...byId.values()];
}

async function fetchReviewsHtml(
    client: WalmartHttpClient,
    url: string,
    country: 'US' | 'CA',
    maxRetries = 2,
): Promise<{ html: string; $: Awaited<ReturnType<WalmartHttpClient['fetchCheerio']>>['$'] } | null> {
    const { html, $ } = await client.fetchCheerio(url, {
        country,
        waitSelector: 'script#__NEXT_DATA__',
        useAdvancedLoad: true,
        maxRetries,
    });
    if (isBlockedShell(html)) return null;
    return { html, $ };
}

export async function runProductReviews(
    input: ActorInput,
    client: WalmartHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = (input.country ?? 'US') as 'US' | 'CA';
    const maxPerProduct = Math.min(input.reviewsMaxPerProduct ?? 20, 100);
    const sortBy = input.reviewsSortBy ?? 'recommended';
    const targets = buildReviewTargets(input, ctx);

    if (!targets.length) {
        ctx.log.warning(
            'Product Reviews enabled but no item IDs — add reviewItemIds or run Product Search with searchScrapeReviews',
        );
        return;
    }

    ctx.log.info(`Product Reviews: ${targets.length} item(s), max ${maxPerProduct} each`);

    for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        const { itemId } = target;

        if (i > 0) await interItemDelay();

        const collected: ReviewRecord[] = [];
        const seenReviewIds = new Set<string>();

        ctx.log.info(`Fetching reviews for item ${itemId}${target.keyword ? ` (from "${target.keyword}" #${target.position})` : ''}`);

        try {
            const productUrl = buildProductUrl(itemId, country);
            const reviewsUrl = buildReviewsPageUrl(itemId, country, 1);
            let reviews: ReviewRecord[] = [];

            // Reviews hub first — lighter than full PDP and often has more review rows
            const hubFetch = await fetchReviewsHtml(client, reviewsUrl, country);
            if (hubFetch) {
                reviews = parseProductReviewsPage(hubFetch.html, hubFetch.$, itemId, country, sortBy);
            }

            if (!reviews.length) {
                ctx.log.info(`  Trying PDP for ${itemId}`);
                const pdpFetch = await fetchReviewsHtml(client, productUrl, country);
                if (pdpFetch) {
                    reviews = parseProductReviewsPage(pdpFetch.html, pdpFetch.$, itemId, country, sortBy);
                }
            }

            if (!reviews.length) {
                ctx.log.warning(`No reviews extracted for ${itemId}`);
                continue;
            }

            for (const review of reviews) {
                const id = review.reviewId ?? `${review.author}-${review.reviewDate}`;
                if (seenReviewIds.has(id)) continue;
                seenReviewIds.add(id);
                collected.push(applySearchContext(review, target));
            }

            for (let page = 2; collected.length < maxPerProduct && page <= 3; page++) {
                const pageUrl = buildReviewsPageUrl(itemId, country, page);
                ctx.log.info(`  Reviews page ${page} for ${itemId}`);

                try {
                    const pageFetch = await fetchReviewsHtml(client, pageUrl, country);
                    if (!pageFetch) break;

                    const pageReviews = parseProductReviewsPage(pageFetch.html, pageFetch.$, itemId, country, sortBy);
                    if (!pageReviews.length) break;

                    let added = 0;
                    for (const review of pageReviews) {
                        const id = review.reviewId ?? `${review.author}-${review.reviewDate}`;
                        if (seenReviewIds.has(id)) continue;
                        seenReviewIds.add(id);
                        collected.push(applySearchContext(review, target));
                        added += 1;
                        if (collected.length >= maxPerProduct) break;
                    }

                    if (added === 0) break;
                } catch {
                    ctx.log.info(`  Reviews page ${page} unavailable — using ${collected.length} review(s)`);
                    break;
                }
            }

            const toPush = collected.slice(0, maxPerProduct);
            for (const review of toPush) {
                await ctx.pushData(review);
            }

            ctx.log.info(
                `  Pushed ${toPush.length} review(s) for ${itemId} (${toPush.filter((r) => r.photos.length).length} with photos)`,
            );
        } catch (e: any) {
            ctx.log.warning(`Reviews for ${itemId} failed: ${e.message || e}`);
        }
    }

    ctx.log.info('Product Reviews: completed');
}

function applySearchContext(review: ReviewRecord, target: SearchReviewTarget): ReviewRecord {
    if (!target.keyword && target.productAverageRating == null) return review;

    return {
        ...review,
        searchKeyword: target.keyword ?? review.searchKeyword ?? null,
        searchPosition: target.position ?? review.searchPosition ?? null,
        productAverageRating: target.productAverageRating ?? review.productAverageRating ?? null,
        reviewCount: target.productReviewCount ?? review.reviewCount ?? null,
    };
}
