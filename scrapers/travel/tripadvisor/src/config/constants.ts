/** Tripadvisor endpoints, page sizes and internal defaults. */

export const BASE_URL = 'https://www.tripadvisor.com';

/** Listing pages return 30 businesses per page. */
export const LISTING_PAGE_SIZE = 30;
/** Review pages return 15 reviews per page. */
export const REVIEWS_PAGE_SIZE = 15;

/** Marker used by the interstitial challenge page. */
export const BLOCK_PAGE_MARKER = 'captcha-delivery.com';
/** Anything smaller than this is treated as an incomplete response. */
export const MIN_VALID_HTML = 10_000;

/** Time allowed for a single page attempt. */
export const DEFAULT_TIMEOUT_MS = 12_000;
/** Extra slack before an attempt is abandoned outright. */
export const ATTEMPT_GRACE_MS = 3_000;
export const CONNECT_TIMEOUT_MS = 8_000;
/** Total time allowed for one page, retries included. */
export const DEFAULT_BUDGET_MS = 28_000;
/** Attempts per page. */
export const MAX_RETRIES = 4;
export const RETRY_BASE_DELAY_MS = 350;
export const RETRY_MAX_DELAY_MS = 1_500;

/** Businesses worked on at the same time. */
export const ENRICH_CONCURRENCY = 8;
/** Markets collected at the same time — a second market no longer waits for the first. */
export const MARKET_CONCURRENCY = 3;

/** Per-page limits used by each collection path. */
export const FETCH_PROFILES = {
    listingPage: { maxAttempts: 4, timeoutMs: 15_000, budgetMs: 50_000 },
    detailPage: { maxAttempts: 3, timeoutMs: 12_000, budgetMs: 28_000 },
    reviewPage: { maxAttempts: 3, timeoutMs: 12_000, budgetMs: 28_000 },
} as const;

/** Time kept in reserve for wrapping up before the platform stops the run. */
export const RUN_DEADLINE_RESERVE_MS = 45_000;
export const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const DEFAULTS = {
    maxItems: 1000,
    maxPagesPerTask: 20,
    maxReviewsPerPlace: 30,
    enrichListings: true,
} as const;

export const CATEGORY_LABEL: Record<'restaurant' | 'hotel' | 'attraction', string> = {
    restaurant: 'Restaurants',
    hotel: 'Hotels',
    attraction: 'Attractions',
};

/** Common markets with their Tripadvisor geo IDs. */
export const GEO_BY_LOCATION: Record<string, string> = {
    'new york': '60763',
    'new york, ny': '60763',
    nyc: '60763',
    'los angeles': '32655',
    'los angeles, ca': '32655',
    'chicago': '35805',
    'chicago, il': '35805',
    'miami': '34438',
    'miami, fl': '34438',
    'austin': '30196',
    'austin, tx': '30196',
    'san francisco': '60713',
    'san francisco, ca': '60713',
    london: '186338',
    paris: '187147',
    tokyo: '298184',
    'las vegas': '45963',
    'las vegas, nv': '45963',
};

/** Listing page path per category. */
export function listingPath(category: 'restaurant' | 'hotel' | 'attraction', geoId: string, offset = 0): string {
    if (category === 'hotel') return `/Hotels-g${geoId}-oa${offset}`;
    if (category === 'attraction') return `/Attractions-g${geoId}-oa${offset}`;
    return `/Restaurants-g${geoId}-oa${offset}`;
}

/** Detail page prefix per category. */
export function detailPrefix(category: 'restaurant' | 'hotel' | 'attraction'): string {
    if (category === 'hotel') return 'Hotel_Review';
    if (category === 'attraction') return 'Attraction_Review';
    return 'Restaurant_Review';
}

export function normalizeGeoId(raw: unknown): string | null {
    if (raw == null) return null;
    const value = String(raw).trim().replace(/^g/i, '').replace(/[^0-9]/g, '');
    return value || null;
}
