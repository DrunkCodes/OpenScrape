import type { CheerioAPI } from 'cheerio';
import type {
    CategoryBrowseRecord,
    EbayCountryCode,
    SearchProductRecord,
} from '../types.js';
import { buildEbayUrl, detectCountryFromUrl, getMarketplace } from '../config/countries.js';
import { nowIso } from '../utils/parsing.js';
import {
    buildSearchUrl,
    hasNextSearchPage,
    parseSearchResults,
    type SearchUrlOptions,
} from './productSearch.js';
import { SEARCH_WAIT_SELECTOR } from '../utils/html.js';

export interface CategoryTarget {
    categoryId: string;
    query: string;
}

export function extractCategoryIdFromUrl(url: string): string | null {
    try {
        const parsed = new URL(url);
        const sacat = parsed.searchParams.get('_sacat');
        if (sacat && /^\d+$/.test(sacat)) return sacat;

        const pathMatch = parsed.pathname.match(/\/b\/(?:[^/]+\/)?(\d+)/i);
        if (pathMatch) return pathMatch[1];
    } catch {
        return null;
    }
    return null;
}

export function resolveCategoryTargets(
    categoryIds: string[] | undefined,
    categoryUrls: string[] | undefined,
    defaultQuery: string,
): CategoryTarget[] {
    const targets: CategoryTarget[] = [];
    const seen = new Set<string>();

    for (const id of categoryIds ?? []) {
        const categoryId = id.trim();
        if (!categoryId || seen.has(categoryId)) continue;
        seen.add(categoryId);
        targets.push({ categoryId, query: defaultQuery });
    }

    for (const rawUrl of categoryUrls ?? []) {
        const url = rawUrl.trim();
        if (!url) continue;
        const categoryId = extractCategoryIdFromUrl(url);
        if (!categoryId || seen.has(categoryId)) continue;
        seen.add(categoryId);

        let query = defaultQuery;
        try {
            const nkw = new URL(url).searchParams.get('_nkw');
            if (nkw?.trim()) query = nkw.trim();
        } catch {
            // ignore malformed URL
        }

        targets.push({ categoryId, query });
    }

    return targets;
}

export function buildCategoryBrowseUrl(
    categoryId: string,
    query: string,
    country: EbayCountryCode,
    page: number,
    options: SearchUrlOptions = {},
): string {
    const searchBase = buildSearchUrl(query || ' ', country, page, options);
    const url = new URL(searchBase);
    url.searchParams.set('_sacat', categoryId);
    if (!query.trim()) url.searchParams.delete('_nkw');
    return url.toString();
}

function toCategoryRecord(
    searchRecord: Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>,
    categoryId: string,
): Omit<CategoryBrowseRecord, 'featureType' | 'scrapedAt'> {
    return {
        country: searchRecord.country,
        url: searchRecord.url,
        itemId: searchRecord.itemId,
        title: searchRecord.title,
        price: searchRecord.price,
        currency: searchRecord.currency,
        rating: null,
        reviewCount: null,
        categoryId,
        categories: [categoryId],
        position: searchRecord.position,
        imageUrl: searchRecord.imageUrl,
    };
}

export function parseCategoryBrowseResults(
    html: string,
    $: CheerioAPI,
    country: EbayCountryCode,
    categoryId: string,
    query: string,
    startPosition: number,
): Omit<CategoryBrowseRecord, 'featureType' | 'scrapedAt'>[] {
    const keyword = query.trim() || `category:${categoryId}`;
    const searchResults = parseSearchResults(html, $, country, keyword, startPosition);
    return searchResults.map((record) => toCategoryRecord(record, categoryId));
}

export function withCategoryMeta(
    records: Omit<CategoryBrowseRecord, 'featureType' | 'scrapedAt'>[],
): CategoryBrowseRecord[] {
    const scrapedAt = nowIso();
    return records.map((record) => ({ ...record, featureType: 'category_browse' as const, scrapedAt }));
}

export function hasNextCategoryPage(html: string, currentPage: number): boolean {
    return hasNextSearchPage(html, currentPage);
}

export function detectCategoryCountryFromUrl(url: string, fallback: EbayCountryCode): EbayCountryCode {
    return detectCountryFromUrl(url) ?? fallback;
}

export function categoryListingUrl(categoryId: string, country: EbayCountryCode = 'US'): string {
    return buildEbayUrl(`/b/${categoryId}`, country);
}

export function getCategoryCurrency(country: EbayCountryCode): string {
    return getMarketplace(country).currency;
}

export { SEARCH_WAIT_SELECTOR };
