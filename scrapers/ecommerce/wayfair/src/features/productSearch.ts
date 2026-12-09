import type { ActorInput, RunContext, SearchProductRef, SearchRecord } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { parseSearchResults, buildSearchUrl, hasNextPage } from '../parsers/productSearch.js';
import { nowIso } from '../utils/parsing.js';
import { formatSearchRecordForDataset } from '../utils/mergeRecords.js';

export interface ProductSearchResult {
  refs: SearchProductRef[];
  records: SearchRecord[];
}

export async function runProductSearch(
  input: ActorInput,
  client: WayfairHttpClient,
  ctx: RunContext,
  options?: { deferPush?: boolean },
): Promise<ProductSearchResult> {
  const deferPush = options?.deferPush ?? false;
  const keywords = (input.searchKeywords?.length
    ? input.searchKeywords
    : (input as any).searchKeyword
      ? [(input as any).searchKeyword]
      : []
  ).map(k => k.trim()).filter(Boolean);

  if (!keywords.length) {
    ctx.log.warning('Product Search enabled but no keywords — skipping');
    return { refs: [], records: [] };
  }

  const country = (input.country || 'US') as any;
  const amount = Math.min(Math.max(input.searchMaxResultsPerKeyword || 10, 1), 200);
  const maxPages = Math.max(1, input.searchMaxPages || 3);
  const startPage = Math.max(1, input.searchPage || 1);

  let total = 0;
  const foundProducts: SearchProductRef[] = [];
  const allRecords: SearchRecord[] = [];

  for (const keyword of keywords) {
    ctx.log.info(`Product Search: "${keyword}" on ${country}, target ${amount}`);

    const collected: SearchRecord[] = [];
    let page = startPage;

    const isFirstRequest = page === startPage && keyword === keywords[0];
    const initialDelay = isFirstRequest ? 18000 + Math.random() * 12000 : 4000 + Math.random() * 4000;
    await new Promise(r => setTimeout(r, initialDelay));

    while (collected.length < amount && page <= startPage + maxPages - 1) {
      const searchUrl = buildSearchUrl(keyword, country, page);
      ctx.log.info(`Fetching search page ${page}: ${searchUrl}`);

      let pageSuccess = false;
      for (let pageAttempt = 1; pageAttempt <= 3; pageAttempt++) {
        try {
          const { html, $ } = await client.fetchCheerio(searchUrl, {
            country,
            waitSelector: 'a[href*="/pdp/"]',
          });

          const pageResults = parseSearchResults(html, $, country, searchUrl, collected.length);
          if (!pageResults.length) {
            ctx.log.info(`No more results on page ${page}`);
            pageSuccess = true;
            break;
          }

          for (const r of pageResults.slice(0, amount - collected.length)) {
            if (r.sku && r.url) foundProducts.push({ sku: r.sku, url: r.url });
            collected.push({
              ...r,
              featureType: 'product_search' as const,
              scrapedAt: nowIso(),
            });
          }

          if (!hasNextPage(html, page)) break;
          pageSuccess = true;
          page += 1;
          break;
        } catch (e: any) {
          ctx.log.warning(`Search page ${page} attempt ${pageAttempt} failed: ${e.message}`);
          if (pageAttempt < 3) {
            await new Promise(r => setTimeout(r, 5000 + Math.random() * 5000));
          }
        }
      }
      if (!pageSuccess) {
        ctx.log.warning(`Search page ${page} failed after retries, stopping`);
        break;
      }
    }

    if (!deferPush) {
      for (const rec of collected) {
        await ctx.pushData(formatSearchRecordForDataset(rec));
        total++;
      }
    } else {
      total += collected.length;
    }

    allRecords.push(...collected);
    ctx.log.info(`Product Search "${keyword}": ${deferPush ? 'collected' : 'pushed'} ${collected.length}`);
  }

  ctx.log.info(`Product Search total: ${total} record(s)${deferPush ? ' (deferred push for merge)' : ''}`);

  await new Promise(r => setTimeout(r, 3000 + Math.random() * 4000));

  const bySku = new Map<string, SearchProductRef>();
  for (const p of foundProducts) {
    if (!bySku.has(p.sku)) bySku.set(p.sku, p);
  }

  return { refs: [...bySku.values()], records: allRecords };
}
