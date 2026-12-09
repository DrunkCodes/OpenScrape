import type { ActorInput, RunContext } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { detectAndParse, findNextPageUrl } from '../parsers/urlScraper.js';
import { nowIso } from '../utils/parsing.js';

export async function runScrapeByUrl(input: ActorInput, client: WayfairHttpClient, ctx: RunContext) {
  let urls: string[] = (input.scrapeUrls as string[] | undefined) || [];
  if (urls.length === 0 && (input as any).scrapeUrl) {
    urls = [(input as any).scrapeUrl];
  }

  if (!urls.length) {
    ctx.log.warning('Scrape By URL enabled but no URLs — skipping');
    return;
  }

  const country = (input.country || 'US') as any;
  const maxPages = Math.max(1, input.scrapeMaxPages || 1);

  for (const rawUrl of urls) {
    let currentUrl = rawUrl;
    let pagesScraped = 0;

    while (currentUrl && pagesScraped < maxPages) {
      ctx.log.info(`ScrapeByUrl [page ${pagesScraped + 1}]: ${currentUrl}`);

      try {
        const { html } = await client.fetchCheerio(currentUrl, { country, waitSelector: 'h1, a[href*="/pdp/"]' });
        const { pageType, data } = detectAndParse(currentUrl, html, country);

        const record = {
          featureType: 'scrape_by_url' as const,
          country,
          scrapedAt: nowIso(),
          url: currentUrl,
          pageType,
          data,
        };

        await ctx.pushData(record as any);
        pagesScraped++;

        if (pagesScraped < maxPages) {
          const next = findNextPageUrl(currentUrl, html);
          currentUrl = next || '';
        } else {
          currentUrl = '';
        }
      } catch (e: any) {
        ctx.log.warning(`Scrape ${currentUrl} failed: ${e.message}`);
        currentUrl = '';
      }
    }

    ctx.log.info(`ScrapeByUrl finished for ${rawUrl} (${pagesScraped} pages)`);
  }
}
