import type { ActorInput, RunContext } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';
import { parseDealsPage } from '../parsers/deals.js';
import { createListingRunState, logDebugHtml, pushUniqueListingRecords } from './listingRun.js';
import { fetchListingPage } from '../utils/listingFetch.js';
import { buildCategoryPageUrl, buildDealsUrl } from '../utils/listingUrls.js';

export async function runDeals(
    input: ActorInput,
    client: WalmartHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = (input.country ?? 'US') as 'US' | 'CA';
    const dealsType = input.dealsType ?? 'all';
    const maxProducts = input.dealsMaxProducts ?? 50;
    const maxPages = input.scrapeMaxPages ?? 3;

    const baseUrl = input.dealsCategory?.startsWith('http')
        ? input.dealsCategory
        : buildDealsUrl(dealsType, country);

    ctx.log.info(`Deals: type=${dealsType}, max=${maxProducts}, url=${baseUrl}`);

    const state = createListingRunState();
    let consecutiveFailures = 0;

    for (let page = 1; page <= maxPages; page++) {
        if (state.totalPushed >= maxProducts) break;

        const url = buildCategoryPageUrl(baseUrl, page);
        ctx.log.info(`Deals page ${page}: ${url}`);

        try {
            const { html, $ } = await fetchListingPage(client, url, country);
            const records = parseDealsPage(html, $, baseUrl, country, dealsType);
            const remaining = maxProducts - state.totalPushed;
            const pushed = await pushUniqueListingRecords(records.slice(0, remaining), maxProducts, state, ctx);

            logDebugHtml(ctx, `deals-${dealsType}-p${page}`, html, pushed);
            ctx.log.info(`  Pushed ${pushed} deal products (page ${page}, total ${state.totalPushed}/${maxProducts})`);

            consecutiveFailures = 0;
            if (pushed === 0) break;
        } catch (e: any) {
            consecutiveFailures += 1;
            ctx.log.warning(`Deals page ${page} failed: ${e.message || e}`);
            if (consecutiveFailures >= 2) break;
        }
    }

    ctx.log.info('Deals: completed');
}
