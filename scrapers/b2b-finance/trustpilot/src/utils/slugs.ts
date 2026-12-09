/**
 * URL and identifier helpers for Trustpilot. Turns what a user types (a company
 * name, a domain, a full profile link, or a category) into the shapes this
 * directory uses, so a task never lands on a missing page.
 */

export const TRUSTPILOT_BASE = 'https://www.trustpilot.com';

/** Company search results page for a keyword query. */
export function searchUrl(query: string, page = 1, country?: string): string {
    const params = new URLSearchParams({ query: query.trim() });
    if (page > 1) params.set('page', String(page));
    const base = country ? `https://${country.toLowerCase()}.trustpilot.com` : TRUSTPILOT_BASE;
    return `${base}/search?${params.toString()}`;
}

/** Category browse page for a category slug (e.g. `electronics_technology`). */
export function categoryUrl(categorySlug: string, page = 1): string {
    const slug = normalizeCategory(categorySlug);
    const base = `${TRUSTPILOT_BASE}/categories/${slug}`;
    return page > 1 ? `${base}?page=${page}` : base;
}

/** Public company profile address for a domain. */
export function profileUrl(domain: string, page = 1): string {
    const base = `${TRUSTPILOT_BASE}/review/${domain}`;
    return page > 1 ? `${base}?page=${page}` : base;
}

/** Compare loose inputs: strip protocol, www, trailing slashes and paths. */
export function normalizeDomain(input: string): string {
    let raw = String(input ?? '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) {
        try {
            raw = new URL(raw).hostname;
        } catch {
            /* keep raw */
        }
    }
    return raw
        .toLowerCase()
        .replace(/^www\./, '')
        .replace(/\/+$/, '')
        .split(/[/?#]/)[0];
}

/** Any recognizable Trustpilot company reference → a clean domain. */
export function toDomain(input: string): string | null {
    const raw = String(input ?? '').trim();
    if (!raw) return null;

    if (/^https?:\/\//i.test(raw)) {
        try {
            const parsed = new URL(raw);
            const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
            if (!host.endsWith('trustpilot.com')) return normalizeDomain(raw) || null;
            const match = parsed.pathname.match(/\/review\/([^/?#]+)/i);
            return match ? decodeURIComponent(match[1]).toLowerCase() : null;
        } catch {
            return null;
        }
    }

    const domain = normalizeDomain(raw);
    return domain && domain.includes('.') ? domain : null;
}

/** Category slug shape used by category browse pages. */
export function normalizeCategory(input: string): string {
    return String(input ?? '')
        .trim()
        .toLowerCase()
        .replace(/&/g, ' ')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

/** Pull a display name out of a domain when only a domain was provided. */
export function displayNameFromDomain(domain: string): string {
    const head = domain.replace(/\.(com|net|org|io|co|co\.uk|uk|de|fr|es|it|nl|au|ca|se|dk|fi|no|pl|br|mx|jp|in)$/i, '');
    const label = head.split(/[.-]/)[0] || domain;
    return label.charAt(0).toUpperCase() + label.slice(1);
}
