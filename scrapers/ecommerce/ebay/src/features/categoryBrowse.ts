import type { ActorInput, BuyingFormat, RunContext, SearchCondition, SearchSortBy, ShowOnlyFilter } from '../types.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import {
    buildCategoryBrowseUrl,
    hasNextCategoryPage,
    parseCategoryBrowseResults,
    resolveCategoryTargets,
    SEARCH_WAIT_SELECTOR,
    withCategoryMeta,
} from '../parsers/categoryBrowse.js';

export async function runCategoryBrowse(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const targets = resolveCategoryTargets(input.categoryIds, input.categoryUrls, input.categoryQuery ?? '');
    if (!targets.length) {
        ctx.log.warning('Category Browse enabled but no category IDs/URLs — skipping');
        return;
    }

    const country = input.categoryCountry ?? 'US';
    const amount = Math.min(Math.max(input.categoryMaxProducts ?? 50, 1), 100);
    const startPage = Math.max(1, input.categoryPage ?? 1);
    const maxPages = Math.max(1, input.categoryMaxPages ?? 5);
    const options = {
        sort: (input.searchSortBy ?? 'best_match') as SearchSortBy,
        condition: resolveSearchCondition(input),
        buyingFormat: resolveBuyingFormat(input),
        minPrice: input.searchMinPrice,
        maxPrice: input.searchMaxPrice,
        showOnly: resolveShowOnly(input),
    };

    let totalPushed = 0;

    for (const target of targets) {
        ctx.log.info(
            `Category Browse: category ${target.categoryId} query "${target.query || '*'}" on ${country}, target ${amount}`,
        );

        const collected: ReturnType<typeof parseCategoryBrowseResults> = [];
        let page = startPage;
        const endPage = startPage + maxPages - 1;

        while (collected.length < amount && page <= endPage) {
            const url = buildCategoryBrowseUrl(target.categoryId, target.query, country, page, options);
            ctx.log.info(`Fetching category page ${page}: ${url}`);

            const { html, $ } = await client.fetchCheerio(url, {
                country,
                waitSelector: SEARCH_WAIT_SELECTOR,
            });

            const pageResults = parseCategoryBrowseResults(
                html,
                $,
                country,
                target.categoryId,
                target.query,
                collected.length,
            );
            if (!pageResults.length) {
                ctx.log.info(`No more category results on page ${page}`);
                break;
            }

            collected.push(...pageResults);
            if (!hasNextCategoryPage(html, page) || collected.length >= amount) break;
            page += 1;
        }

        const records = withCategoryMeta(collected.slice(0, amount));
        for (const record of records) {
            const canContinue = await ctx.pushData(record);
            if (!canContinue) {
                ctx.log.info(`Category Browse total: ${totalPushed} record(s) (spending limit reached)`);
                return;
            }
            totalPushed += 1;
        }

        ctx.log.info(`Category Browse ${target.categoryId}: pushed ${records.length} record(s)`);
    }

    ctx.log.info(`Category Browse total: ${totalPushed} record(s)`);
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
