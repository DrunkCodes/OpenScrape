import type { ActorInput, RunContext } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';
import { parseBestSellersPage } from '../parsers/bestSellers.js';
import { createListingRunState, logDebugHtml, pushUniqueListingRecords } from './listingRun.js';
import { fetchListingPage } from '../utils/listingFetch.js';
import { buildCategoryPageUrl, defaultBestSellersUrl } from '../utils/listingUrls.js';

export async function runBestSellers(
    input: ActorInput,
    client: WalmartHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = (input.country ?? 'US') as 'US' | 'CA';
    const maxProducts = input.bestSellerMaxProducts ?? 50;
    const maxPages = input.scrapeMaxPages ?? 2;

    const urls = (input.bestSellersCategoryUrls ?? []).filter(Boolean);
    const categoryUrls = urls.length ? urls : [defaultBestSellersUrl(country)];

    ctx.log.info(`Best Sellers: ${categoryUrls.length} URL(s), max ${maxProducts} products each`);

    for (const baseUrl of categoryUrls) {
        const state = createListingRunState();
        let consecutiveFailures = 0;

        ctx.log.info(`Best sellers category: ${baseUrl}`);

        for (let page = 1; page <= maxPages; page++) {
            if (state.totalPushed >= maxProducts) break;

            const url = buildCategoryPageUrl(baseUrl, page);

            try {
                const { html, $ } = await fetchListingPage(client, url, country);
                const records = parseBestSellersPage(html, $, baseUrl, country);
                const remaining = maxProducts - state.totalPushed;
                const pushed = await pushUniqueListingRecords(records.slice(0, remaining), maxProducts, state, ctx);

                logDebugHtml(ctx, `bestsellers-p${page}`, html, pushed);
                ctx.log.info(`  Pushed ${pushed} ranked products (page ${page}, total ${state.totalPushed}/${maxProducts})`);

                consecutiveFailures = 0;
                if (pushed === 0) break;
            } catch (e: any) {
                consecutiveFailures += 1;
                ctx.log.warning(`Best sellers page ${page} failed: ${e.message || e}`);
                if (consecutiveFailures >= 2) break;
            }
        }
    }

    ctx.log.info('Best Sellers: completed');
}
