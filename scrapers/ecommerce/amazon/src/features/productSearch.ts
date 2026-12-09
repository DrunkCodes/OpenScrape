import type { ActorInput, RunContext } from '../types.js';
import type { AmazonHttpClient } from '../utils/httpClient.js';
import {
    buildSearchUrl,
    hasNextSearchPage,
    parseSearchResults,
    withSearchMeta,
} from '../parsers/productSearch.js';

export async function runProductSearch(
    input: ActorInput,
    client: AmazonHttpClient,
    ctx: RunContext,
): Promise<void> {
    const keywords = (input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword?.trim()
          ? [input.searchKeyword.trim()]
          : []
    ).map((k) => k.trim()).filter(Boolean);

    if (!keywords.length) {
        ctx.log.warning('Product Search enabled but no keywords — skipping');
        return;
    }

    const country = input.searchCountry ?? 'US';
    const amount = Math.min(Math.max(input.searchAmount ?? input.searchMaxResultsPerKeyword ?? 10, 1), 500);
    const startPage = Math.max(1, input.searchPage ?? 1);
    const maxPages = Math.max(1, input.searchMaxPages ?? 1);
    const options = {
        sortBy: input.searchSortBy,
        productCondition: input.searchProductCondition,
        isPrime: input.searchIsPrime,
        dealsAndDiscounts: input.searchDealsAndDiscounts,
        fourStarsAndUp: input.searchFourStarsAndUp,
    };

    let totalPushed = 0;

    for (const keyword of keywords) {
        ctx.log.info(`Product Search: "${keyword}" on ${country}, target ${amount} results`);

        const collected: ReturnType<typeof parseSearchResults> = [];
        let page = startPage;
        const endPage = startPage + maxPages - 1;

        while (collected.length < amount && page <= endPage) {
            const url = buildSearchUrl(keyword, country, page, options);
            ctx.log.info(`Fetching search page ${page}: ${url}`);

            const { html, $ } = await client.fetchCheerio(url, {
                country,
                waitSelector: '[data-component-type="s-search-result"], .s-result-item',
            });

            const pageResults = parseSearchResults(html, $, country, url, collected.length);
            if (!pageResults.length) {
                ctx.log.info(`No more search results on page ${page}`);
                break;
            }

            collected.push(...pageResults);

            if (!hasNextSearchPage(html, page) || collected.length >= amount) break;
            page += 1;
        }

        const records = withSearchMeta(collected.slice(0, amount));
        for (const record of records) {
            await ctx.pushData(record);
            totalPushed += 1;
        }

        ctx.log.info(`Product Search "${keyword}": pushed ${records.length} record(s)`);
    }

    ctx.log.info(`Product Search total: ${totalPushed} record(s)`);
}
