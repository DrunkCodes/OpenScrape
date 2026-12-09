import type { ActorInput, RunContext } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';
import { parseUrlPage, detectPageType } from '../parsers/urlScraper.js';
import { createListingRunState, logDebugHtml, pushUniqueListingRecords } from './listingRun.js';
import { fetchListingPage } from '../utils/listingFetch.js';
import { buildCategoryPageUrl } from '../utils/listingUrls.js';

export async function runScrapeByUrl(
    input: ActorInput,
    client: WalmartHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = (input.country ?? 'US') as 'US' | 'CA';
    const urls = input.scrapeUrls ?? [];
    const maxPages = input.scrapeMaxPages ?? 1;

    if (!urls.length) {
        ctx.log.warning('Scrape By URL enabled but scrapeUrls is empty — skipping');
        return;
    }

    ctx.log.info(`Scrape By URL: ${urls.length} URL(s)`);

    for (const sourceUrl of urls) {
        const pageType = detectPageType(sourceUrl);
        ctx.log.info(`Scraping ${sourceUrl} (detected: ${pageType})`);

        try {
            if (pageType === 'product') {
                const { html, $ } = await client.fetchCheerio(sourceUrl, {
                    country,
                    waitSelector: 'script#__NEXT_DATA__, h1[itemprop="name"]',
                    useAdvancedLoad: true,
                });
                const result = parseUrlPage(sourceUrl, html, $, country, input);
                await ctx.pushData(result.scrapeRecord);
                for (const record of result.records) {
                    await ctx.pushData(record);
                }
                ctx.log.info(`  Product scrape: ${result.records.length} record(s)`);
                continue;
            }

            const state = createListingRunState();
            const maxRecords = 100;

            for (let page = 1; page <= maxPages; page++) {
                const url = buildCategoryPageUrl(sourceUrl, page);
                const { html, $ } = await fetchListingPage(client, url, country);
                const result = parseUrlPage(url, html, $, country, input);

                if (page === 1) {
                    await ctx.pushData({
                        ...result.scrapeRecord,
                        url: sourceUrl,
                        data: {
                            ...result.scrapeRecord.data,
                            detectedFrom: sourceUrl,
                        },
                    });
                }

                const listRecords = result.records.filter((r) => r.featureType !== 'product_details');
                const pushed = await pushUniqueListingRecords(
                    listRecords.slice(0, maxRecords - state.totalPushed),
                    maxRecords,
                    state,
                    ctx,
                );

                logDebugHtml(ctx, `scrape-url-p${page}`, html, pushed);
                ctx.log.info(`  Page ${page}: pushed ${pushed} records (${result.pageType})`);

                if (pushed === 0) break;
            }
        } catch (e: any) {
            ctx.log.warning(`Scrape failed for ${sourceUrl}: ${e.message || e}`);
        }
    }

    ctx.log.info('Scrape By URL: completed');
}
