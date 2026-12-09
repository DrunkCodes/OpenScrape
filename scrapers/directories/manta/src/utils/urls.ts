/**
 * Manta URL helpers.
 *
 * Company pages: /c/{id}/{slug}. Search results live under /search with a
 * keyword plus a resolved market; the client supplies the market coordinates
 * so the directory returns results for that area rather than nationwide.
 */

const BASE = 'https://www.manta.com';

/** US state names ↔ abbreviations, for "City, ST" and "City, State" input. */
const STATE_ABBR: Record<string, string> = {
    alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO',
    connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA',
    hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS',
    kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA',
    michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT',
    nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM',
    'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK',
    oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC',
    'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA',
    washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};

const STATE_NAMES: Record<string, string> = Object.fromEntries(
    Object.entries(STATE_ABBR).map(([name, abbr]) => [abbr, name.replace(/\b\w/g, (c) => c.toUpperCase())]),
);

export function slugify(s: string): string {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export interface ParsedLocation {
    city: string;
    /** Two-letter state code, when the input named one. */
    state: string;
    /** Full state name, when it can be derived. */
    stateName?: string;
}

/**
 * Parse a market string into city + state.
 * Accepts "New York, NY", "Austin, TX", "Chicago, Illinois" and bare cities.
 */
export function parseLocation(location: string): ParsedLocation | null {
    const raw = (location || '').trim();
    if (!raw) return null;

    const withState = raw.match(/^(.+?)\s*,\s*([A-Za-z][A-Za-z.\s]*)$/);
    if (withState) {
        const city = withState[1]!.trim();
        const stateRaw = withState[2]!.trim().replace(/\./g, '');
        if (city.length >= 2) {
            const abbr = stateRaw.length === 2
                ? stateRaw.toUpperCase()
                : STATE_ABBR[stateRaw.toLowerCase()];
            if (abbr) return { city, state: abbr, stateName: STATE_NAMES[abbr] };
            // Unknown state token — keep the city, let the resolver decide.
            return { city, state: '' };
        }
    }

    if (raw.length >= 2) return { city: raw, state: '' };
    return null;
}

/**
 * Build the results URL for one search task.
 * `pt` is the resolved market centre ("lat,lng") — without it the directory
 * answers nationwide, so callers resolve it first.
 */
export function buildSearchUrl(opts: {
    keyword: string;
    city: string;
    state: string;
    country?: string;
    pt?: string;
    pageSize: number;
}): string {
    const params = new URLSearchParams();
    params.set('search', opts.keyword.trim());
    params.set('context', 'unknown');
    params.set('search_source', 'nav');
    if (opts.city) params.set('city', opts.city);
    if (opts.state) params.set('state', opts.state);
    params.set('country', opts.country || 'United States');
    if (opts.pt) params.set('pt', opts.pt);
    params.set('page_size', String(Math.max(1, Math.min(opts.pageSize, 100))));
    return `${BASE}/search?${params.toString()}`;
}

/** Make any path or absolute Manta link absolute. */
export function absoluteUrl(raw: string): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    return `${BASE}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

/** Extract the company id from /c/{id}/{slug}. */
export function extractCompanyId(url: string): string | null {
    const m = String(url || '').match(/\/c\/([a-z0-9]+)(?:\/|$|\?)/i);
    return m ? m[1]! : null;
}

export function isCompanyUrl(url: string): boolean {
    return /manta\.com\/c\/[a-z0-9]+/i.test(url);
}

/** True when a link points at a third-party site rather than the directory. */
export function isMantaUrl(url: string): boolean {
    return /(^|\.)manta\.com/i.test(url) || /^\/\//.test(url) || /^\/[^/]/.test(url);
}

/**
 * Decode the outbound website link. The directory wrapper carries the real
 * destination percent-encoded in a query parameter.
 */
export function decodeWebsiteLink(href: string | undefined, base = BASE): string | undefined {
    if (!href) return undefined;
    try {
        const url = href.startsWith('http') ? new URL(href) : new URL(href, base);
        const target = url.searchParams.get('redirect') || url.searchParams.get('url');
        if (!target) return undefined;
        const decoded = decodeURIComponent(target);
        if (!/^https?:\/\//i.test(decoded)) return undefined;
        return decoded.replace(/[?#].*$/, '').replace(/\/+$/, '');
    } catch {
        return undefined;
    }
}

/** Strip tracking/query noise from a company profile URL. */
export function cleanProfileUrl(url: string): string {
    try {
        const u = new URL(url);
        return `${u.origin}${u.pathname}`;
    } catch {
        return url.split('?')[0]!;
    }
}
