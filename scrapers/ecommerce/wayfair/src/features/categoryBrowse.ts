import type { ActorInput, RunContext } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { parseSearchResults } from '../parsers/productSearch.js';
import { nowIso, cleanText } from '../utils/parsing.js';

function cleanCategoryName(url: string, html: string): string {
  const title = cleanText(html.match(/<title>([^<]+)<\/title>/i)?.[1] || '');
  if (title) return title.split('|')[0].trim();
  const slug = url.split('/').pop()?.replace(/[-_]/g, ' ').replace(/\.[^.]+$/, '') || url;
  return cleanText(slug) || 'Category';
}

export async function runCategoryBrowse(input: ActorInput, client: WayfairHttpClient, ctx: RunContext) {
  const urls: string[] = (input.categoryUrls?.length ? input.categoryUrls : input.bestSellerCategoryUrls) || [];
  const country = (input.country || 'US') as any;
  const max: number = input.categoryMaxProducts || input.bestSellerMaxProducts || 30;

  const targets = urls.length ? urls : ['https://www.wayfair.com/furniture/cat/furniture-c45974.html'];

  for (const target of targets) {
    ctx.log.info(`Category Browse: ${target}`);

    try {
      const { html, $ } = await client.fetchCheerio(target, { country, waitSelector: 'a[href*="/pdp/"]' });
      const results = parseSearchResults(html, $, country, target, 0).slice(0, max);

      const categoryName = cleanCategoryName(target, html);
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        await ctx.pushData({
          ...r,
          featureType: 'category_browse' as const,
          scrapedAt: nowIso(),
          categoryName,
          rank: r.position || (i + 1),
          isBestSeller: /best seller|top rated/i.test(html),
        } as any);
      }
      ctx.log.info(`Category Browse: pushed ${results.length} from ${categoryName}`);
    } catch (e: any) {
      ctx.log.warning(`Category browse failed: ${e.message}`);
    }
  }
}
