import type { ActorInput, RunContext } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { parseReviews, parseReviewSummary } from '../parsers/productReviews.js';
import { nowIso } from '../utils/parsing.js';
import { buildWayfairUrl } from '../config/countries.js';

export async function runProductReviews(input: ActorInput, client: WayfairHttpClient, ctx: RunContext) {
  const skus = ((input as any).reviewsSkus || input.productSkus || []) as string[];
  if (!skus.length) {
    ctx.log.warning('Product Reviews enabled but no reviewsSkus — skipping');
    return;
  }

  const country = (input.country || 'US') as any;
  const maxPer = (input as any).reviewsMaxPerProduct || (input as any).reviewsAmount || 10;

  for (const sku of skus.slice(0, 20)) {
    const url = buildWayfairUrl(`/furniture/pdp/placeholder-${sku}.html`, country);
    ctx.log.info(`Product Reviews for ${sku} (max ${maxPer})`);

    try {
      const { html, $ } = await client.fetchCheerio(url, { 
        country, 
        waitSelector: 'h1, [class*="review"], [data-test-id*="review"]',
        timeoutMs: 90000 
      });
      // Extra scroll to trigger lazy reviews
      // (the client already does some, but we can rely on longer wait)

      const summary = parseReviewSummary(html);
      const individualReviews = parseReviews(html, $, sku);

      // Always push at least the summary
      const summaryRecord = {
        reviewId: `${sku}-summary`,
        rating: summary.rating,
        title: 'Review summary',
        body: `${summary.reviewCount || 0} reviews`,
        author: null,
        date: null,
        verifiedPurchase: null,
        helpfulVotes: null,
        photos: [],
      };

      const toPush = individualReviews.length > 0 ? individualReviews.slice(0, maxPer) : [summaryRecord];

      for (const rev of toPush) {
        await ctx.pushData({
          featureType: 'product_reviews' as const,
          country,
          scrapedAt: nowIso(),
          url,
          sku: sku.toLowerCase(),
          ...rev,
        } as any);
      }

      ctx.log.info(`Reviews for ${sku}: ${summary.reviewCount || 0} total, extracted ${toPush.length} (rating ${summary.rating})`);
    } catch (e: any) {
      ctx.log.warning(`Reviews for ${sku} failed: ${e.message}`);
    }
  }
}
