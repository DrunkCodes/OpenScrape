/**
 * Yellow Pages Canada addressing helpers.
 *
 * Turns what a user types ("plumber" + "toronto, on") into the exact shapes
 * the directory uses, so a search task never lands on a missing page, and a
 * pasted business id or link always resolves back to the same listing.
 */
import type { SearchSort } from '../types.js';

export const YELLOWPAGES_CA_ORIGIN = 'https://www.yellowpages.ca';

/** Sort options the directory itself offers. */
const SORT_PARAMS: Record<SearchSort, string | null> = {
    relevance: null,
    rating: 'rat',
    reviews: 'rev',
    rating_reviews: 'recrev',
    name: 'alph',
    distance: 'prox',
};

/** Collapse whitespace and drop a redundant country suffix. */
export function normalizeWhere(input: string): string {
    return String(input ?? '')
        .replace(/\s+/g, ' ')
        .replace(/,\s*(canada|ca)\s*$/i, '')
        .trim();
}

/** Collapse whitespace on the search term. */
export function normalizeWhat(input: string): string {
    return String(input ?? '').replace(/\s+/g, ' ').trim();
}

/** Path segment encoding: spaces become `+`, everything else is escaped. */
function segment(value: string): string {
    return encodeURIComponent(value).replace(/%20/g, '+');
}

/**
 * Search results page for a term inside a location.
 * Page 1 has no page suffix requirement — the directory accepts `si/1`.
 */
export function searchUrl(what: string, where: string, page = 1, sort: SearchSort = 'relevance'): string {
    const base = `${YELLOWPAGES_CA_ORIGIN}/search/si/${Math.max(1, page)}/${segment(normalizeWhat(what))}/${segment(normalizeWhere(where))}`;
    const sortParam = SORT_PARAMS[sort];
    return sortParam ? `${base}?sortby=${sortParam}` : base;
}

/** Zero-based page index → URL (kept next to searchUrl for clarity). */
export function searchUrlForPageIndex(what: string, where: string, pageIndex: number, sort: SearchSort): string {
    return searchUrl(what, where, pageIndex + 1, sort);
}

/**
 * Rewrite the page number of a results address. Used to walk deeper pages from
 * the address the directory itself settled on, so a term it renames (for
 * example "restaurant" → "Restaurants") keeps paging correctly instead of
 * snapping back to the first page.
 */
export function withPageNumber(url: string, page: number): string {
    const target = Math.max(1, Math.floor(page));
    return url.replace(/(\/search\/si\/)\d+(\/)/i, `$1${target}$2`);
}

/** Business listing address for a numeric id (the directory resolves it). */
export function listingUrlFor(listingId: string): string {
    return `${YELLOWPAGES_CA_ORIGIN}/bus/${listingId}.html`;
}

/** Pull the numeric business id out of any listing link or bare id. */
export function extractListingId(input: string): string | null {
    const raw = String(input ?? '').trim();
    if (!raw) return null;
    const fromPath = raw.match(/\/(\d{3,})\.html/i) ?? raw.match(/\/merchant\/(\d{3,})/i);
    if (fromPath) return fromPath[1];
    const digits = raw.replace(/[^\d]/g, '');
    return digits.length >= 3 && digits.length <= 12 ? digits : null;
}

/** Is this a link on the directory itself? */
export function isYellowPagesUrl(url: string): boolean {
    try {
        return /(^|\.)yellowpages\.ca$/i.test(new URL(url).hostname);
    } catch {
        return false;
    }
}

/** Resolve any accepted input (link or id) to a canonical listing address. */
export function toListingUrl(input: string): string | null {
    const raw = String(input ?? '').trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) {
        return isYellowPagesUrl(raw) ? raw : null;
    }
    const id = extractListingId(raw);
    return id ? listingUrlFor(id) : null;
}

/** Which kind of directory page is this link? */
export function classifyListingUrl(url: string): 'business' | 'search' | null {
    if (!isYellowPagesUrl(url)) return null;
    try {
        const path = new URL(url).pathname;
        if (/^\/bus\//i.test(path) || /^\/merchant\//i.test(path)) return 'business';
        if (/^\/search\//i.test(path)) return 'search';
        return null;
    } catch {
        return null;
    }
}

/** Decode a passed-through redirect link into the real destination. */
export function resolveRedirectTarget(href: string): string | null {
    const raw = String(href ?? '').trim();
    if (!raw) return null;
    const encoded = raw.match(/[?&]redirect=([^&]+)/i)?.[1];
    const candidate = encoded ? decodeURIComponent(encoded) : raw;
    if (!/^https?:\/\//i.test(candidate)) return null;
    try {
        return new URL(candidate).toString();
    } catch {
        return null;
    }
}

/** Social platform for a URL, when it is one. */
export function socialPlatformFor(url: string): string | null {
    let host: string;
    try {
        host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
        return null;
    }
    if (host.endsWith('facebook.com')) return 'facebook';
    if (host === 'x.com' || host.endsWith('twitter.com')) return 'twitter';
    if (host.endsWith('instagram.com')) return 'instagram';
    if (host.endsWith('linkedin.com')) return 'linkedin';
    if (host.endsWith('youtube.com')) return 'youtube';
    if (host.endsWith('tiktok.com')) return 'tiktok';
    if (host.endsWith('pinterest.com')) return 'pinterest';
    return null;
}
