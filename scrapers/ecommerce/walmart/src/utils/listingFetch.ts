import type { WalmartCountryCode } from '../types.js';
import type { FetchHtmlOptions, WalmartHttpClient } from './httpClient.js';

/** Tuned fetch options for search/category listing pages (not PDP). */
export const LISTING_FETCH_OPTIONS: FetchHtmlOptions = {
    waitSelector: 'script#__NEXT_DATA__, [data-item-id], [data-automation-id="product-title"], [data-automation-id="search-result"]',
    timeoutMs: 120_000,
    maxRetries: 5,
    useAdvancedLoad: false,
};

export async function fetchListingPage(
    client: WalmartHttpClient,
    url: string,
    country: WalmartCountryCode,
    overrides: Partial<FetchHtmlOptions> = {},
) {
    return client.fetchCheerio(url, {
        ...LISTING_FETCH_OPTIONS,
        country,
        ...overrides,
    });
}