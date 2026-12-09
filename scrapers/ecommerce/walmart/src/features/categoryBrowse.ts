import type { ActorInput, RunContext } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';
import { parseCategoryBrowse } from '../parsers/categoryBrowse.js';
import { createListingRunState, logDebugHtml, pushUniqueListingRecords } from './listingRun.js';
import { fetchListingPage } from '../utils/listingFetch.js';
import { buildCategoryPageUrl } from '../utils/listingUrls.js';

export async function runCategoryBrowse(
    input: ActorInput,
    client: WalmartHttpClient,
    ctx: RunContext
): Promise<void> {
    const country = (input.country ?? 'US') as 'US' | 'CA';
    const urls = input.categoryUrls || [];
    const maxPages = input.categoryMaxPages ?? 1;
    const maxProducts = input.categoryMaxProducts ?? 20;

    if (!urls.length) {
        ctx.log.warning('Category Browse enabled but no categoryUrls provided — skipping');
        return;
    }

    ctx.log.info(`Category Browse: ${urls.length} category URL(s) on ${country}`);

    for (const baseUrl of urls) {
        const state = createListingRunState();
        let consecutiveFailures = 0;

        for (let page = 1; page <= maxPages; page++) {
            if (state.totalPushed >= maxProducts) break;

            const url = buildCategoryPageUrl(baseUrl, page);
            ctx.log.info(`Browsing category: ${baseUrl} page ${page}`);

            try {
                const { html, $ } = await fetchListingPage(client, url, country);
                const records = parseCategoryBrowse(html, $, baseUrl, page, country);
                const remaining = maxProducts - state.totalPushed;
                const pushed = await pushUniqueListingRecords(records.slice(0, remaining), maxProducts, state, ctx);

                logDebugHtml(ctx, `category-p${page}`, html, pushed);
                ctx.log.info(`  Pushed ${pushed} products from category page ${page} (${state.totalPushed}/${maxProducts} total)`);

                consecutiveFailures = 0;

                if (pushed === 0) break;

                if (records.length < 8 && page < maxPages) {
                    ctx.log.info(`  Short category page (${records.length} parsed) — may be last page`);
                }
            } catch (e: any) {
                consecutiveFailures += 1;
                ctx.log.warning(`Category browse for ${baseUrl} page ${page} failed: ${e.message || e}`);
                if (consecutiveFailures >= 2) break;
            }
        }
    }

    ctx.log.info('Category Browse: completed');
}