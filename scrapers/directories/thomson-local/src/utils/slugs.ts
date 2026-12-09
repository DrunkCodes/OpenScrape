/**
 * Keyword + location helpers and Thomson Local address builders.
 */

const BASE = 'https://www.thomsonlocal.com';

/** Trim a keyword to the directory's own search form. */
export function normalizeKeyword(input: string): string {
    return String(input || '').replace(/\s+/g, ' ').trim();
}

/** Trim a UK location: drop country/region suffixes users often paste. */
export function normalizeLocation(input: string): string {
    let raw = String(input || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    raw = raw.split(',')[0].trim();
    raw = raw.replace(/\s+(uk|england|scotland|wales|northern ireland)$/i, '').trim();
    return raw;
}

function slugify(value: string): string {
    return String(value || '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

/** Canonical search address: /search/{what}/{where} with ?page=N past page 1. */
export function searchUrl(keywordSlug: string, locationSlug: string, page = 1): string {
    const what = slugify(keywordSlug) || 'businesses';
    const where = slugify(locationSlug) || 'uk';
    const base = `${BASE}/search/${encodeURIComponent(what)}/${encodeURIComponent(where)}`;
    return page > 1 ? `${base}?page=${page}` : base;
}

/** Pull the numeric business key out of a listing address. */
export function extractBusinessId(url: string): string | undefined {
    const path = String(url || '').split(/[?#]/)[0].replace(/\/+$/, '');
    if (!path) return undefined;
    const m = path.match(/\/(\d+)(?:\/\d+)?$/);
    return m?.[1];
}

/** Accepts a pasted listing address. Returns null when it is not a Thomson Local business page. */
export function toProfileUrl(input: string): string | null {
    const raw = String(input || '').trim();
    if (!raw) return null;
    if (!/^https?:\/\//i.test(raw)) return null;
    try {
        const parsed = new URL(raw);
        if (!/(^|\.)thomsonlocal\.com$/i.test(parsed.hostname)) return null;
        if (!/\/search\//i.test(parsed.pathname)) return null;
        const id = extractBusinessId(parsed.pathname);
        if (!id) return null;
        return `${BASE}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
        return null;
    }
}

/** Stable dedupe key for a listing. */
export function listingKey(url: string): string {
    const id = extractBusinessId(url);
    if (id) return id;
    return String(url || '').split(/[?#]/)[0].toLowerCase();
}

export { BASE as THOMSONLOCAL_BASE };
