import type { ActorInput, BuyingFormat, RunContext, SearchCondition, SearchSortBy, ShowOnlyFilter } from '../types.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import {
    buildSearchUrl,
    hasNextSearchPage,
    parseSearchResults,
    SEARCH_WAIT_SELECTOR,
    withSearchMeta,
} from '../parsers/productSearch.js';

export async function runProductSearch(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const keywords = (input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword?.trim()
          ? [input.searchKeyword.trim()]
          : []
    )
        .map((k) => k.trim())
        .filter(Boolean);

    if (!keywords.length) {
        ctx.log.warning('Product Search enabled but no keywords — skipping');
        return;
    }

    const country = input.searchCountry ?? 'US';
    const amount = Math.min(
        Math.max(input.searchMaxResults ?? input.searchMaxResultsPerKeyword ?? 10, 1),
        500,
    );
    const startPage = Math.max(1, input.searchPage ?? 1);
    const maxPages = Math.max(1, input.searchMaxPages ?? 10);
    const options = {
        sort: (input.searchSortBy ?? 'best_match') as SearchSortBy,
        condition: resolveSearchCondition(input),
        buyingFormat: resolveBuyingFormat(input),
        minPrice: input.searchMinPrice,
        maxPrice: input.searchMaxPrice,
        showOnly: resolveShowOnly(input),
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
                waitSelector: SEARCH_WAIT_SELECTOR,
            });

            const pageResults = parseSearchResults(html, $, country, keyword, collected.length);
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
            const canContinue = await ctx.pushData(record);
            if (!canContinue) {
                ctx.log.info(`Product Search total: ${totalPushed} record(s) (spending limit reached)`);
                return;
            }
            totalPushed += 1;
        }

        ctx.log.info(`Product Search "${keyword}": pushed ${records.length} record(s)`);
    }

    ctx.log.info(`Product Search total: ${totalPushed} record(s)`);
}

function resolveSearchCondition(input: ActorInput): SearchCondition {
    const map: Record<string, SearchCondition> = {
        all: 'all',
        new: 'new',
        used: 'used',
        'not-specified': 'not_specified',
        'for-parts': 'for_parts',
    };
    return map[input.searchCondition ?? 'all'] ?? 'all';
}

function resolveBuyingFormat(input: ActorInput): BuyingFormat | undefined {
    const map: Record<string, BuyingFormat | undefined> = {
        all: undefined,
        auction: 'auction',
        'buy-it-now': 'buy_it_now',
        'best-offer': 'accepts_offers',
        classified: 'classified',
    };
    return map[input.searchBuyingFormat ?? 'all'];
}

function resolveShowOnly(input: ActorInput): ShowOnlyFilter[] {
    const map: Record<string, ShowOnlyFilter> = {
        'free-shipping': 'free_shipping',
        'returns-accepted': 'returns_accepted',
        'authorized-seller': 'authorized_seller',
        deals: 'deals',
        completed: 'completed_items',
        sold: 'sold_items',
    };
    return (input.searchShowOnly ?? [])
        .map((value) => map[value])
        .filter(Boolean) as ShowOnlyFilter[];
}
