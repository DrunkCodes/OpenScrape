import { buildMarketplaceUrl, getMarketplace } from '../config/countries.js';
import type { AmazonCountryCode } from '../types.js';
import { isNoResultsPage } from './search.js';

/**
 * A seller's full catalog is available as a merchant-filtered search;
 * the result-info bar contains the exact total ("1-48 of 2,347 results").
 */
export function buildSellerCatalogUrl(sellerId: string, country: AmazonCountryCode): string {
    const { marketplaceId } = getMarketplace(country);
    const params = new URLSearchParams({ me: sellerId.toUpperCase(), marketplaceID: marketplaceId });
    return buildMarketplaceUrl(`/s?${params.toString()}`, country);
}

/**
 * Parse the total listing count from the merchant-filtered search page.
 * Handles "2,347 results", "1-48 of over 2,000 results", "1-60 of 3,624 Results".
 */
export function parseProductCount(html: string): number | null {
    if (isNoResultsPage(html)) return 0;
    // Strip tags so markup between "of" / "over" and the number can't break the match.
    const text = html.replace(/<[^>]+>/g, ' ');
    const ofMatch =
        text.match(/1-\d+ of (?:over\s+)?([\d,]+)\s+results?/i) ??
        text.match(/of (?:over\s+)?([\d,]+)\s+results?/i) ??
        text.match(/([\d,]+)\s+results?/i);
    if (!ofMatch) return null;
    const value = parseInt(ofMatch[1].replace(/,/g, ''), 10);
    return Number.isFinite(value) && value >= 0 ? value : null;
}
