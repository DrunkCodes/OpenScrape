import type { CheerioAPI } from 'cheerio';
import type { BestSellerRecord, WalmartCountryCode } from '../types.js';
import { buildBestSellerRecord, parseListingPage } from './listingShared.js';

export function parseBestSellersPage(
    html: string,
    $: CheerioAPI,
    categoryUrl: string,
    country: WalmartCountryCode,
): BestSellerRecord[] {
    const items = parseListingPage(html, $, country);

    return items
        .slice(0, 200)
        .map((fields, index) => buildBestSellerRecord(fields, country, categoryUrl, index + 1));
}
