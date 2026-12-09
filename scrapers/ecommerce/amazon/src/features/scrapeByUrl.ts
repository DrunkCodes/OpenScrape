import type { ActorInput, RunContext } from '../types.js';
import type { AmazonHttpClient } from '../utils/httpClient.js';
import { parseUrlPage } from '../parsers/urlScraper.js';

export async function runScrapeByUrl(
    input: ActorInput,
    client: AmazonHttpClient,
    ctx: RunContext,
): Promise<void> {
    const url = input.scrapeUrl?.trim();
    if (!url || !/amazon\./i.test(url)) {
        ctx.log.warning('Scrape By URL enabled but scrapeUrl is missing or not an Amazon URL — skipping');
        return;
    }

    const country = input.scrapeUrlCountry ?? 'US';
    ctx.log.info(`Scrape By URL: ${url}`);

    const { html, $ } = await client.fetchCheerio(url, { country });
    const record = parseUrlPage(url, html, $, country);
    await ctx.pushData(record);

    ctx.log.info(`Scrape By URL: pushed 1 record (pageType=${record.pageType})`);
}
