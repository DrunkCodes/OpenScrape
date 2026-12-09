import type { ActorInput, DatasetRecord, RunContext } from './types.js';
import type { WayfairHttpClient } from './utils/httpClient.js';
import { normalizeInput as normalizeInputFn } from './normalizeInput.js';
import { runProductSearch } from './features/productSearch.js';
import { runSearchWithDetails } from './features/searchWithDetails.js';
import { runProductDetails } from './features/productDetails.js';
import { runProductReviews } from './features/productReviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runDeals } from './features/deals.js';
import { runCategoryBrowse } from './features/categoryBrowse.js';
import { runProductMedia } from './features/productMedia.js';

export function validateInput(input: ActorInput) {
  const enabled: string[] = [];
  if (input.enableProductSearch !== false) enabled.push('search');
  if (input.enableProductDetails) enabled.push('details');
  if (input.enableProductReviews) enabled.push('reviews');
  if (input.enableScrapeByUrl) enabled.push('scrape');
  if (input.enableDeals) enabled.push('deals');
  if (input.enableCategoryBrowse) enabled.push('category');
  if (input.enableProductMedia) enabled.push('media');

  if (!enabled.length) throw new Error('No features enabled. Enable at least one.');

  if (input.enableProductDetails) {
    const hasStandalone = (input.productSkus && (input.productSkus as any[]).length) || (input.productUrls && (input.productUrls as any[]).length);
    const willUseSearchResults = (input as any).searchIncludeProductDetails && input.enableProductSearch !== false;
    if (!hasStandalone && !willUseSearchResults) {
      throw new Error('Product Details enabled but no SKUs/URLs provided and "Also fetch full product details" (inside search) is not enabled.');
    }
  }

  if (input.enableProductReviews) {
    const has = input.reviewsSkus && (input.reviewsSkus as any[]).length;
    if (!has) throw new Error('Product Reviews enabled but no reviewsSkus');
  }
}

export async function runActor(
  raw: ActorInput,
  client: WayfairHttpClient,
  pushData: (r: DatasetRecord) => Promise<void>,
  log: RunContext['log'],
): Promise<void> {
  const input = normalizeInputFn(raw);
  validateInput(input);

  const includeDetailsInSearch = input.enableProductSearch !== false && !!(input as any).searchIncludeProductDetails;

  const enabled = [];
  if (input.enableProductSearch !== false) enabled.push('product_search');
  if (input.enableProductDetails) enabled.push('product_details');
  if (input.enableProductReviews) enabled.push('product_reviews');
  if (input.enableScrapeByUrl) enabled.push('scrape_by_url');
  if (input.enableDeals) enabled.push('deals');
  if (input.enableCategoryBrowse) enabled.push('category_browse');
  if (input.enableProductMedia) enabled.push('product_media');

  if (includeDetailsInSearch) enabled.push('search+details (merged)');

  log.info(`Enabled features: ${enabled.join(', ')}`);

  const ctx: RunContext = { pushData, log };

  if (input.enableProductSearch !== false) {
    if (includeDetailsInSearch) {
      const { records } = await runProductSearch(input, client, ctx, { deferPush: true });
      // Let search Chromium fully exit before starting details batch (2 GB tier).
      await new Promise(r => setTimeout(r, 6000 + Math.random() * 4000));
      if (records.length > 0) {
        await runSearchWithDetails(input, client, ctx, records);
      }
      await new Promise(r => setTimeout(r, 3000 + Math.random() * 4000));
    } else {
      await runProductSearch(input, client, ctx);
      await new Promise(r => setTimeout(r, 4000 + Math.random() * 5000));
    }
  }

  // Standalone Product Details using SKUs/URLs the user explicitly provided
  if (input.enableProductDetails) {
    await runProductDetails(input, client, ctx);
    await new Promise(r => setTimeout(r, 3000 + Math.random() * 4000));
  }
  if (input.enableProductReviews) {
    await runProductReviews(input, client, ctx);
  }
  if (input.enableScrapeByUrl) {
    await runScrapeByUrl(input, client, ctx);
  }
  if (input.enableDeals) {
    await runDeals(input, client, ctx);
  }
  if (input.enableCategoryBrowse) {
    await runCategoryBrowse(input, client, ctx);
  }
  if (input.enableProductMedia) {
    await runProductMedia(input, client, ctx);
  }
}
