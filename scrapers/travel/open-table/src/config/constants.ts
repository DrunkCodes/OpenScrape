/** Shared constants and internal defaults. */

export const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const REQUEST_TIMEOUT_MS = 35_000;
export const MAX_FETCH_ATTEMPTS = 6;
export const MAX_ITEMS_CAP = 1_000_000;

/** Marker expected in a healthy page payload. Never surfaced to users. */
export const WINDOW_VARS_MARKER = 'primary-window-vars';

export const DEFAULTS = {
    maxItems: 1000,
    maxDepthPerTask: 20,
    partySize: 2,
    enrichContacts: false,
} as const;

/** OpenTable price bands 1–4. */
export const PRICE_BAND_SYMBOLS: Record<number, string> = {
    1: '$',
    2: '$$',
    3: '$$$',
    4: '$$$$',
};

export function defaultDateTime(): string {
    return new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
}
