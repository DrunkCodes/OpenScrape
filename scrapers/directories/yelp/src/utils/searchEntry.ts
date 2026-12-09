import type { ActorInput } from '../types.js';
import { isGatewayAccessLocale } from '../config/locales.js';

/** True when running on Apify platform (not local `apify run`). */
export function isApifyCloud(): boolean {
    const flag = process.env.APIFY_IS_AT_HOME?.trim().toLowerCase();
    return flag === '1' || flag === 'true' || flag === 'yes';
}

/** On Apify, use regional Yelp gateway domains instead of yelp.com for access. */
export function shouldUseGatewayAccess(accessLocaleCode?: string): boolean {
    return isApifyCloud() || isGatewayAccessLocale(accessLocaleCode);
}

/**
 * Lead-Gen natural navigation rules:
 * - only on first page of a query
 * - skip when location is known (warm homepage + direct Yelp URL instead)
 * - skip on Apify cloud (Google/Bing often time out in containers)
 * - skip when using gateway access (regional yelp domains)
 */
export function shouldUseNaturalNavigation(
    input: ActorInput,
    isFirstPage: boolean,
    hasLocation: boolean,
    accessLocaleCode?: string,
): boolean {
    if (shouldUseGatewayAccess(accessLocaleCode)) return false;
    if (input.searchNaturalNavigation === false) return false;
    if (!isFirstPage) return false;
    if (hasLocation) return false;
    if (isApifyCloud()) return false;
    return true;
}
