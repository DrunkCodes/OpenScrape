import type { CheerioAPI } from 'cheerio';
import type { CategoryBrowseRecord } from '../types.js';
import {
    buildCategoryBrowseRecord,
    parseListingPage,
} from './listingShared.js';

export function parseCategoryBrowse(
    html: string,
    $: CheerioAPI,
    categoryUrl: string,
    _page: number,
    country: 'US' | 'CA',
): CategoryBrowseRecord[] {
    const items = parseListingPage(html, $, country);
    return items
        .slice(0, 40)
        .map((fields, index) => buildCategoryBrowseRecord(fields, country, categoryUrl, index + 1));
}