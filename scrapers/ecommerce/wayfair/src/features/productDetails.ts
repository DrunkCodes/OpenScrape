import type { ActorInput, RunContext, SearchProductRef } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { parseProductDetailsPage } from '../parsers/productDetails.js';
import { extractSkuFromUrl, normalizeWayfairSku } from '../utils/parsing.js';
import { buildWayfairUrl } from '../config/countries.js';

export async function runProductDetails(
  input: ActorInput,
  client: WayfairHttpClient,
  ctx: RunContext,
  overrideProducts?: SearchProductRef[],
) {
  const urlBySku = new Map<string, string>();
  const skus: string[] = [];
  const inputUrls: string[] = (input.productUrls || []) as string[];

  if (overrideProducts && overrideProducts.length > 0) {
    for (const { sku, url } of overrideProducts) {
      const normalized = normalizeWayfairSku(sku);
      if (!normalized) continue;
      skus.push(normalized);
      if (url && extractSkuFromUrl(url) === normalized) urlBySku.set(normalized, url.split('?')[0]);
    }
  } else {
    const rawSkus = (input.productSkus || []) as string[];
    for (const s of rawSkus) {
      const normalized = normalizeWayfairSku(s);
      if (normalized) skus.push(normalized);
    }

    for (const u of inputUrls) {
      const sku = extractSkuFromUrl(u);
      if (sku) {
        skus.push(sku);
        urlBySku.set(sku, u.split('?')[0]);
      }
    }
  }

  if (!skus.length) {
    ctx.log.warning('Product Details enabled but no valid SKUs/URLs — skipping');
    return;
  }

  const uniqueSkus = [...new Set(skus)].slice(0, 50);
  const country = (input.country || 'US') as any;

  const mode = overrideProducts ? 'from search results' : 'standalone';
  ctx.log.info(`Product Details: ${uniqueSkus.length} SKU(s) on ${country} (${mode})`);

  for (const sku of uniqueSkus) {
    const url = urlBySku.get(sku)
      || inputUrls.find(u => extractSkuFromUrl(u) === sku)?.split('?')[0]
      || buildWayfairUrl(`/furniture/pdp/placeholder-${sku}.html`, country);

    if (url.includes('placeholder-')) {
      ctx.log.warning(`No real PDP URL for ${sku} — placeholder may fail or return bad data`);
    }

    ctx.log.info(`Fetching details for ${sku}`);

    await new Promise(r => setTimeout(r, 1500 + Math.random() * 1000));

    try {
      const { html, $ } = await client.fetchCheerio(url, {
        country,
        waitSelector: 'h1, [class*="Specifications"], [data-test-id*="title"]',
        profile: 'pdp',
        maxRetries: 3,
      });

      const record = parseProductDetailsPage(html, $, sku, country, url);
      if (!record.title || /rearranged some furniture/i.test(record.title)) {
        ctx.log.warning(`Details for ${sku}: page looks invalid (${record.title || 'no title'})`);
      }
      await ctx.pushData(record);
    } catch (e: any) {
      ctx.log.warning(`Details for ${sku} failed: ${e.message}`);
    }
  }

  ctx.log.info(`Product Details: finished ${uniqueSkus.length} items`);
}
