import type { ActorInput, RunContext } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { parseSearchResults } from '../parsers/productSearch.js';
import { nowIso } from '../utils/parsing.js';

export async function runDeals(input: ActorInput, client: WayfairHttpClient, ctx: RunContext) {
  const country = (input.country || 'US') as any;
  const max = Math.min(input.dealsMaxProducts || 30, 100);
  const minDiscount = input.dealsMinDiscountPercent || 0;

  // Default deals hub
  const dealsUrl = `https://www.wayfair.com/daily-sales`;

  ctx.log.info(`Deals: fetching from ${dealsUrl}`);

  try {
    const { html, $ } = await client.fetchCheerio(dealsUrl, {
      country,
      waitSelector: 'a[href*="/pdp/"]',
    });

    let results = parseSearchResults(html, $, country, dealsUrl, 0);

    // Detect specific deal badges from page
    const dealBadges = [];
    if (/July 4th Deal/i.test(html)) dealBadges.push('July 4th Deal');
    if (/30-Day Low Price/i.test(html)) dealBadges.push('30-Day Low Price');
    if (/Wayfair Verified/i.test(html)) dealBadges.push('Verified');

    if (minDiscount > 0) {
      results = results.filter((r: any) => (r.discountPercent || 0) >= minDiscount);
    }

    const limited = results.slice(0, max);

    for (const r of limited) {
      await ctx.pushData({
        ...r,
        featureType: 'deals' as const,
        scrapedAt: nowIso(),
        dealType: 'daily-sales',
        dealBadges: dealBadges.length ? dealBadges : ['Daily Sale'],
        imageUrl: r.primaryImageUrl || null,
        brand: r.brand || null,
        reviewCount: r.reviewCount || null,
      } as any);
    }

    ctx.log.info(`Deals: pushed ${limited.length} records`);
  } catch (e: any) {
    ctx.log.warning(`Deals failed: ${e.message}`);
  }
}
