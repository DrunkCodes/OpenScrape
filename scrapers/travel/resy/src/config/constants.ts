/** Shared constants and internal defaults. */

export const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const REQUEST_TIMEOUT_MS = 45_000;
export const MAX_FETCH_ATTEMPTS = 5;
export const MAX_ITEMS_CAP = 1_000_000;

/** Internal page sizes. Kept bounded so each response stays small in memory. */
export const PAGE_SIZE = {
    /** Curated market collections. */
    market: 100,
    /** Global catalog page. */
    catalog: 250,
    /** Geo-radius page. */
    geo: 100,
} as const;

export const DEFAULTS = {
    maxItems: 1_000,
    maxPerTask: 0,
    partySize: 2,
    maxPagesPerTask: 30,
} as const;

/** Optional contact enrichment. */
export const ENRICHMENT = {
    /** Venues resolved in parallel — each resolution is independent. */
    concurrency: 6,
    /** Contact pages read per website while no email has been found yet. */
    maxContactPages: 4,
    /** Attempts per venue before it is reported as unresolved. */
    maxAttempts: 2,
} as const;

/** Resy price tiers 1–4. */
export const PRICE_TIER_SYMBOLS: Record<number, string> = {
    1: '$',
    2: '$$',
    3: '$$$',
    4: '$$$$',
};

/** Public market list keys accepted by the curated market collections. */
export const MARKET_COLLECTIONS = ['top-rated', 'climbing', 'new-on-resy', 'book-tonight'] as const;

export function defaultDay(daysAhead = 3): string {
    const date = new Date(Date.now() + daysAhead * 86_400_000);
    return date.toISOString().slice(0, 10);
}
