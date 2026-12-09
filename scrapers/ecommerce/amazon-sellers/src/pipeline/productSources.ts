import { load } from 'cheerio';
import type { HttpClient } from '../utils/httpClient.js';
import { BlockedError, safeFetchMessage } from '../utils/httpClient.js';
import { sleep } from '../utils/parsing.js';
import { isNoResultsPage, buildSearchUrl, parseSearchResults } from '../parsers/search.js';
import { hasNextSearchPage } from '../utils/html.js';
import {
    buildCategoryUrl,
    hasNextCategoryPage,
    parseCategoryPage,
    type CategoryListType,
} from '../parsers/category.js';
import type { AmazonCountryCode, ProductHit, SourceMode } from '../types.js';

export interface Logger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

/**
 * Stage 1: collect product hits (ASINs + basic info) from the configured source,
 * walking the listing depth until enough products were found or the source is
 * exhausted. `targetProducts` is usually larger than maxSellers since only a
 * share of products yields a *new* seller.
 */
export async function collectProducts(
    source: SourceMode,
    keywords: string[],
    category: string | null,
    country: AmazonCountryCode,
    maxPages: number,
    client: HttpClient,
    log: Logger,
    targetProducts: number,
): Promise<ProductHit[]> {
    const collected: ProductHit[] = [];
    const seenAsins = new Set<string>();

    if (source === 'keyword') {
        if (!keywords.length) {
            throw new Error('Keyword search is enabled but no keywords were provided.');
        }

        outer: for (const keyword of keywords) {
            for (let page = 1; page <= maxPages; page++) {
                const url = buildSearchUrl(keyword, country, page);
                log.info(`Searching "${keyword}" — depth ${page}`);

                // A keyword page sometimes needs a fresh session and a short
                // cooldown before the marketplace serves it again.
                let html = '';
                let $: ReturnType<typeof load> | null = null;
                for (let attempt = 1; attempt <= 4; attempt++) {
                    try {
                        const page_ = await client.fetchCheerio(url, { country });
                        html = page_.html;
                        $ = page_.$;
                    } catch (error) {
                        if (attempt < 4 && error instanceof BlockedError) {
                            await sleep(4_000 * attempt);
                            continue;
                        }
                        log.warning(`Search step unavailable — ${safeFetchMessage(error)}`);
                        $ = null;
                        break;
                    }
                    if (isNoResultsPage(html)) break;
                    if (parseSearchResults(html, $, country, keyword, 0).length > 0) break;
                    if (attempt < 4) await sleep(4_000 * attempt);
                }
                if (!$) break;

                if (isNoResultsPage(html)) {
                    log.info(`Searching "${keyword}" — depth ${page}: no more results for this keyword`);
                    break;
                }
                const items = parseSearchResults(html, $, country, keyword, collected.length);
                const fresh = items.filter((item) => !seenAsins.has(item.asin));
                for (const item of fresh) seenAsins.add(item.asin);
                collected.push(...fresh);
                log.info(`Searching "${keyword}" — ${collected.length} product(s) so far`);
                if (collected.length >= targetProducts) break outer;
                if (!fresh.length || !hasNextSearchPage(html, page)) break;
            }
        }
        return collected.slice(0, targetProducts);
    }

    // Category-based sources: bestsellers / new-releases / movers-shakers / arbitrary URL.
    const listType: CategoryListType | null =
        source === 'bestsellers'
            ? 'bestsellers'
            : source === 'new-releases'
                ? 'new-releases'
                : source === 'movers-shakers'
                    ? 'movers-shakers'
                    : null;
    if (!category) {
        throw new Error('This source requires a category (path or full listing URL).');
    }

    for (let page = 1; page <= maxPages; page++) {
        const url = buildCategoryUrl(category, listType ?? 'bestsellers', country, page);
        log.info(`Category "${category}" — depth ${page}`);
        const { html, $ } = await client.fetchCheerio(url, { country });
        const items = parseCategoryPage(html, $, country, listType ?? 'bestsellers', category, collected.length);
        const fresh = items.filter((item) => !seenAsins.has(item.asin));
        for (const item of fresh) seenAsins.add(item.asin);
        collected.push(...fresh);
        log.info(`Category "${category}" — ${collected.length} product(s) so far`);
        if (collected.length >= targetProducts) break;
        if (!fresh.length || !hasNextCategoryPage(html, page)) break;
    }

    return collected.slice(0, targetProducts);
}
