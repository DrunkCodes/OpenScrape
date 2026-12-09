/**
 * EZlocal URL helpers.
 *
 * Business pages: /{state}/{city}/{category}/{id} (e.g.
 * /ny/new-york/residential-plumber/091464815). Search results live under
 * /search with a keyword (`q`) plus a market (`by`); pages advance with `p`.
 */

const BASE = 'https://ezlocal.com';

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
            // Unknown state token — keep the city, the directory still answers.
            return { city, state: '' };
        }
    }

    if (raw.length >= 2) return { city: raw, state: '' };
    return null;
}

/**
 * Build the results URL for one search task.
 * The market travels as the `by` parameter ("City, ST"); `p` pages through
 * the 25-per-page results.
 */
export function buildSearchUrl(opts: {
    keyword: string;
    location: string;
    page: number;
}): string {
    const params = new URLSearchParams();
    params.set('q', opts.keyword.trim());
    params.set('by', opts.location.trim());
    params.set('z', '');
    if (opts.page > 1) params.set('p', String(opts.page));
    return `${BASE}/search/?${params.toString()}`;
}

/** Make any path or absolute directory link absolute. */
export function absoluteUrl(raw: string): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    return `${BASE}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

/** Extract the business id (trailing digits) from a profile path. */
export function extractBusinessId(url: string): string | null {
    const m = String(url || '').match(/\/(\d{5,})(?:\/|\?|$)/);
    return m ? m[1]! : null;
}

/** True for directory business pages (/st/city/category/id). */
export function isBusinessUrl(url: string): boolean {
    try {
        const u = new URL(url);
        if (!/(^|\.)ezlocal\.com$/i.test(u.hostname)) return false;
        return /\/[a-z]{2}\/[^/]+\/[^/]+\/\d{5,}/i.test(u.pathname);
    } catch {
        return /ezlocal\.com\/[a-z]{2}\/[^/]+\/[^/]+\/\d{5,}/i.test(url);
    }
}

/** True when a link points at the directory rather than a third-party site. */
export function isEzlocalUrl(url: string): boolean {
    return /(^|\.)ezlocal\.com/i.test(url) || /^\/\//.test(url) || /^\/[^/]/.test(url);
}

/** Strip tracking/query noise from a business profile URL. */
export function cleanProfileUrl(url: string): string {
    try {
        const u = new URL(url);
        return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
    } catch {
        return url.split('?')[0]!;
    }
}
