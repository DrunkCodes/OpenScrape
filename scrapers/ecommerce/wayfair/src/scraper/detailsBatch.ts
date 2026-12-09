/**
 * Sequential PDP fetch — one fresh browser per product via httpClient (same
 * pattern as search). Avoids long-lived Crawlee batch sessions that OOM on 2 GB.
 */
import { parseProductDetailsPage } from '../parsers/productDetails.js';
import type { RunContext, SearchRecord, WayfairCountryCode } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { mergeSearchWithDetails, formatMergedRecordForDataset } from '../utils/mergeRecords.js';

/** Wayfair rate-limits PDP requests if we hit them too fast back-to-back. */
const BETWEEN_PRODUCT_MS_MIN = 4000;
const BETWEEN_PRODUCT_MS_MAX = 7000;
const AFTER_FAILURE_MS_MIN = 12_000;
const AFTER_FAILURE_MS_MAX = 20_000;

function isRateLimitError(msg: string | null | undefined): boolean {
  return !!msg && /429|503|rate limit|too many|blocked|empty response/i.test(msg);
}

export async function runDetailsBatch(
  client: WayfairHttpClient,
  searchRecords: SearchRecord[],
  ctx: RunContext,
  country: WayfairCountryCode,
): Promise<{ enriched: number; total: number }> {
  const log = (msg: string) => ctx.log.info(msg);

  log(`Search + Details: ${searchRecords.length} product(s), sequential (fresh browser per product)`);

  let enriched = 0;
  let lastFailedRateLimit = false;

  for (let i = 0; i < searchRecords.length; i++) {
    const search = searchRecords[i];
    if (i > 0) {
      const delay = lastFailedRateLimit
        ? AFTER_FAILURE_MS_MIN + Math.random() * (AFTER_FAILURE_MS_MAX - AFTER_FAILURE_MS_MIN)
        : BETWEEN_PRODUCT_MS_MIN + Math.random() * (BETWEEN_PRODUCT_MS_MAX - BETWEEN_PRODUCT_MS_MIN);
      if (lastFailedRateLimit) log(`Rate-limit cooldown ${Math.round(delay)}ms before next product`);
      await new Promise(r => setTimeout(r, delay));
    }

    const started = Date.now();
    log(`Fetching details for ${search.sku} (position ${search.position})`);

    let details = null;
    let detailsError: string | null = null;

    try {
      const { html, $ } = await client.fetchCheerio(search.url, {
        waitSelector: 'h1, [class*="Specifications"], [data-test-id*="title"]',
        timeoutMs: 75_000,
        maxRetries: 4,
        profile: 'pdp',
      });

      details = parseProductDetailsPage(html, $, search.sku, country, search.url);

      if (!details.title || /rearranged some furniture/i.test(details.title)) {
        detailsError = 'Invalid or missing product page';
        log(`Details for ${search.sku}: ${detailsError}`);
        details = null;
      }
    } catch (e: any) {
      detailsError = e.message || 'Details fetch failed';
      log(`Details for ${search.sku} failed: ${detailsError}`);
    }

    lastFailedRateLimit = !details && isRateLimitError(detailsError);

    const merged = formatMergedRecordForDataset(mergeSearchWithDetails(search, details, detailsError));
    await ctx.pushData(merged);
    if (merged.hasFullDetails) enriched++;

    log(`Details for ${search.sku} finished in ${Date.now() - started}ms (hasFullDetails=${merged.hasFullDetails})`);
  }

  log(`Search + Details: pushed ${searchRecords.length} merged row(s) (${enriched} with full details)`);
  return { enriched, total: searchRecords.length };
}
