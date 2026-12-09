import type { ActorInput, WalmartCountryCode } from '../types.js';

const SEARCH_SORT_PARAMS: Record<NonNullable<ActorInput['searchSort']>, string | undefined> = {
    best_match: undefined,
    price_low: 'price_low',
    price_high: 'price_high',
    rating: 'rating',
    newest: 'newest',
    best_seller: 'best_seller',
};

export function walmartBaseUrl(country: WalmartCountryCode): string {
    return country === 'CA' ? 'https://www.walmart.ca' : 'https://www.walmart.com';
}

export function buildWalmartSearchUrl(
    keyword: string,
    page: number,
    country: WalmartCountryCode,
    sort?: ActorInput['searchSort'],
): string {
    const base = walmartBaseUrl(country);
    const params = new URLSearchParams();
    params.set('q', keyword.trim());
    if (page > 1) params.set('page', String(page));

    const sortParam = sort ? SEARCH_SORT_PARAMS[sort] : undefined;
    if (sortParam) params.set('sort', sortParam);

    return `${base}/search?${params.toString()}`;
}

/** Append or set page query param on category/browse URLs. */
export function buildCategoryPageUrl(baseUrl: string, page: number): string {
    if (page <= 1) return baseUrl;
    try {
        const parsed = new URL(baseUrl);
        parsed.searchParams.set('page', String(page));
        return parsed.toString();
    } catch {
        const sep = baseUrl.includes('?') ? '&' : '?';
        return `${baseUrl}${sep}page=${page}`;
    }
}

export type DealsType = NonNullable<import('../types.js').ActorInput['dealsType']>;

const DEALS_PATHS: Record<DealsType, string> = {
    all: '/shop/deals',
    rollbacks: '/shop/deals/rollback',
    clearance: '/shop/deals/clearance',
    special_buy: '/shop/deals/special-buy',
    flash: '/shop/deals/flash-deals',
};

export function buildDealsUrl(dealsType: DealsType = 'all', country: WalmartCountryCode): string {
    const path = DEALS_PATHS[dealsType] ?? DEALS_PATHS.all;
    return `${walmartBaseUrl(country)}${path}`;
}

export function buildProductUrl(itemId: string, country: WalmartCountryCode): string {
    return `${walmartBaseUrl(country)}/ip/${itemId}`;
}

export function buildReviewsPageUrl(itemId: string, country: WalmartCountryCode, page = 1): string {
    const base = `${walmartBaseUrl(country)}/reviews/product/${itemId}`;
    if (page <= 1) return base;
    return `${base}?page=${page}`;
}

export function defaultBestSellersUrl(country: WalmartCountryCode): string {
    return `${walmartBaseUrl(country)}/browse/electronics/3944?sort=best_seller`;
}

export type WalmartPageType = 'product' | 'search' | 'deals' | 'category' | 'reviews' | 'unknown';

/** Detect Walmart page type from URL path (before fetch). */
export function detectWalmartPageType(url: string): WalmartPageType {
    const lower = url.toLowerCase();
    if (/\/ip\//.test(lower)) return 'product';
    if (/\/search(?:\?|$)/.test(lower) || /[?&]q=/.test(lower)) return 'search';
    if (/\/reviews\//.test(lower)) return 'reviews';
    if (/\/deal|rollback|clearance|special-buy|specialbuys|flash-deals/.test(lower)) return 'deals';
    if (/\/browse\//.test(lower) || /\/cp\//.test(lower) || /best[-_]?seller/i.test(lower)) return 'category';
    return 'unknown';
}

/** Refine page type using `<meta name="pageContext">` when present. */
export function detectWalmartPageTypeFromHtml(html: string, urlFallback: WalmartPageType): WalmartPageType {
    const meta = html.match(/<meta[^>]+name=["']pageContext["'][^>]+content=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (!meta) return urlFallback;
    if (meta.includes('item')) return 'product';
    if (meta.includes('search')) return 'search';
    if (meta.includes('browse') || meta.includes('category')) return 'category';
    if (meta.includes('deal')) return 'deals';
    return urlFallback;
}