import type { ActorInput, RunContext } from '../types.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import { detectCountryFromUrl } from '../config/countries.js';
import {
    buildScrapePageUrl,
    hasNextScrapePage,
    parseUrlPage,
    resolvePageType,
    type ScrapeExtractType,
} from '../parsers/urlScraper.js';
import { SEARCH_WAIT_SELECTOR } from '../utils/html.js';

export async function runScrapeByUrl(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const urls = (input.scrapeUrls?.length
        ? input.scrapeUrls
        : input.scrapeUrl?.trim()
          ? [input.scrapeUrl.trim()]
          : []
    )
        .map((url) => url.trim())
        .filter(Boolean);

    if (!urls.length) {
        ctx.log.warning('Scrape By URL enabled but no URLs — skipping');
        return;
    }

    const fallbackCountry = input.scrapeUrlCountry ?? 'US';
    const extractType = (input.scrapeExtractType ?? 'auto') as ScrapeExtractType;
    const maxPages = Math.max(1, input.scrapeMaxPages ?? 1);
    let totalPushed = 0;

    for (const sourceUrl of urls) {
        const country = detectCountryFromUrl(sourceUrl) ?? fallbackCountry;
        ctx.log.info(`Scrape By URL: ${sourceUrl} (${country})`);

        let page = 1;
        let currentUrl = sourceUrl;

        while (page <= maxPages) {
            ctx.log.info(`Fetching scrape page ${page}: ${currentUrl}`);

            const { html, $ } = await client.fetchCheerio(currentUrl, {
                country,
                waitSelector: SEARCH_WAIT_SELECTOR,
            });

            const record = parseUrlPage(currentUrl, html, $, country, extractType);
            const canContinue = await ctx.pushData(record);
            if (!canContinue) {
                ctx.log.info(`Scrape By URL total: ${totalPushed} record(s) (spending limit reached)`);
                return;
            }
            totalPushed += 1;

            const pageType = resolvePageType(currentUrl, html, extractType);
            if (page >= maxPages || !hasNextScrapePage(html, pageType, page)) break;

            page += 1;
            currentUrl = buildScrapePageUrl(sourceUrl, pageType, page);
        }

        ctx.log.info(`Scrape By URL ${sourceUrl}: pushed record(s) with pageType=${extractType}`);
    }

    ctx.log.info(`Scrape By URL total: ${totalPushed} record(s)`);
}
