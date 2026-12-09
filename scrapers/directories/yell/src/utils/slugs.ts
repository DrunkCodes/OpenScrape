/**
 * Keyword + location helpers and Yell address builders. Turns what a user types
 * ("plumbers", "Bristol, UK", "BS1") into the shapes this directory uses, so a
 * search task never lands on a missing page.
 */

const BASE = 'https://www.yell.com';

/** Trim a keyword to the directory's own search form. */
export function normalizeKeyword(input: string): string {
    return String(input || '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Trim a UK location: drop country/region suffixes users often paste. */
export function normalizeLocation(input: string): string {
    let raw = String(input || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    raw = raw.split(',')[0].trim();
    raw = raw.replace(/\s+(uk|england|scotland|wales|northern ireland)$/i, '').trim();
    return raw;
}

/** Keyword search inside a location (page 1 carries no page parameter). */
export function searchUrl(keyword: string, location: string, page = 1): string {
    const params = new URLSearchParams({ keywords: keyword, location });
    if (page > 1) params.set('pageNum', String(page));
    return `${BASE}/ucs/UcsSearchAction.do?${params.toString()}`;
}

/** Public listing address for a business. */
export function profileUrl(slugOrPath: string): string {
    const clean = String(slugOrPath || '').replace(/^\/+/, '').replace(/^biz\//, '').replace(/\/+$/, '');
    return `${BASE}/biz/${clean}/`;
}

/** Pull the numeric business key out of a Yell listing address or slug. */
export function extractBusinessId(url: string): string | undefined {
    const path = String(url || '').split(/[?#]/)[0].replace(/\/+$/, '');
    if (!path) return undefined;
    const m = path.match(/-(\d+)$/);
    return m?.[1];
}

/** Slash path for a listing, used as a stable dedupe key. */
export function listingPath(url: string): string {
    const m = String(url || '').match(/\/biz\/([^/?#]+)/i);
    return m?.[1] ?? '';
}

/** Accepts a pasted listing address or a bare listing path. */
export function toProfileUrl(input: string): string | null {
    const raw = String(input || '').trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) {
        try {
            const parsed = new URL(raw);
            if (!/(^|\.)yell\.com$/i.test(parsed.hostname.replace(/^www\./, ''))) return null;
            const path = listingPath(parsed.pathname);
            return path ? profileUrl(path) : null;
        } catch {
            return null;
        }
    }
    const path = listingPath(raw) ?? raw.replace(/^\/+|\/+$/g, '');
    return path ? profileUrl(path) : null;
}

export { BASE as YELL_BASE };
