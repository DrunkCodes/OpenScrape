import type { CheerioAPI } from 'cheerio';
import type { SearchProductRecord } from '../types.js';
import {
    buildSearchProductRecord,
    parseListingPage,
} from './listingShared.js';

/**
 * Parse Walmart search results page.
 * Primary: __NEXT_DATA__ itemStacks + contentLayout modules; DOM fallback.
 */
export function parseSearchResults(
    html: string,
    $: CheerioAPI,
    keyword: string,
    page: number,
    country: 'US' | 'CA',
): SearchProductRecord[] {
    const items = parseListingPage(html, $, country);
    return items
        .slice(0, 40)
        .map((fields, index) => buildSearchProductRecord(fields, country, keyword, page, index + 1));
}