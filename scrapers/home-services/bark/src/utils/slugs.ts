/**
 * Bark directory URL helpers.
 *
 * Directory grammar (observed):
 *   /en/{market}/{category}/                     category root
 *   /en/{market}/{category}/{state}/{city}/      category + city (state-aware markets)
 *   /en/{market}/{category}/{city}/              category + city (other markets)
 *   /en/{market}/company/{slug}/{id}/            professional profile
 *   /en/{market}/b/{slug}/{id}/                  professional profile
 */

/** Markets with a {state} segment between category and city. */
const STATE_AWARE_MARKETS = new Set(['us', 'ca']);

const US_STATE_ABBR: Record<string, string> = {
    alabama: 'al', alaska: 'ak', arizona: 'az', arkansas: 'ar', california: 'ca',
    colorado: 'co', connecticut: 'ct', delaware: 'de', florida: 'fl', georgia: 'ga',
    hawaii: 'hi', idaho: 'id', illinois: 'il', indiana: 'in', iowa: 'ia', kansas: 'ks',
    kentucky: 'ky', louisiana: 'la', maine: 'me', maryland: 'md', massachusetts: 'ma',
    michigan: 'mi', minnesota: 'mn', mississippi: 'ms', missouri: 'mo', montana: 'mt',
    nebraska: 'ne', nevada: 'nv', 'new-hampshire': 'nh', 'new-jersey': 'nj',
    'new-mexico': 'nm', 'new-york': 'ny', 'north-carolina': 'nc', 'north-dakota': 'nd',
    ohio: 'oh', oklahoma: 'ok', oregon: 'or', pennsylvania: 'pa', 'rhode-island': 'ri',
    'south-carolina': 'sc', 'south-dakota': 'sd', tennessee: 'tn', texas: 'tx',
    utah: 'ut', vermont: 'vt', virginia: 'va', washington: 'wa', 'west-virginia': 'wv',
    wisconsin: 'wi', wyoming: 'wy', 'district-of-columbia': 'dc',
};

export function slugify(s: string): string {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export const DEFAULT_MARKET = 'us';
const MARKETS = new Set(['us', 'gb', 'ca', 'ie', 'za', 'au', 'nz', 'sg', 'fr', 'de']);

export function normalizeMarket(market?: string): string {
    const m = slugify(market || DEFAULT_MARKET);
    if (MARKETS.has(m)) return m;
    // Common aliases
    if (m === 'uk') return 'gb';
    if (m === 'usa' || m === 'united-states') return 'us';
    return DEFAULT_MARKET;
}

export interface ResolvedLocation {
    /** State/country segment for the URL (may equal the market on non-US listings). */
    region: string;
    /** City segment for the URL. */
    city: string;
    /** True when the location itself names a US state (e.g. "New York, NY"). */
    hasUsState: boolean;
}

/** Full state-name slug for a 2-letter abbr ("ny" → "new-york"). */
const FULL_STATE_SLUG: Record<string, string> = Object.fromEntries(
    Object.entries(US_STATE_ABBR).map(([full, abbr]) => [abbr, full]),
);

/** Resolve a US state abbr or full name to the full state slug used in listing URLs. */
function usStateSlug(token: string): string | null {
    const t = token.toLowerCase();
    if (US_STATE_ABBR[t]) return t;
    if (FULL_STATE_SLUG[t]) return FULL_STATE_SLUG[t];
    return null;
}

/**
 * Resolve a free-text location against a listing page's own location links.
 * Strategy: try the obvious slugs first; the caller falls back to the page's
 * linked states/cities when a guess misses.
 */
export function resolveLocation(location: string, market: string): ResolvedLocation | null {
    const raw = (location || '').trim();
    if (!raw) return null;
    const mkt = normalizeMarket(market);

    // "City, ST" (US-style)
    const m = raw.match(/^(.+?)[,\s]+([A-Za-z]{2})$/);
    if (m && STATE_AWARE_MARKETS.has(mkt)) {
        const stateSlug = usStateSlug(m[2]);
        if (stateSlug) return { region: stateSlug, city: slugify(m[1]), hasUsState: true };
    }

    const slug = slugify(raw);
    const parts = slug.split('-').filter(Boolean);

    // "new-york-ny" style tail
    if (STATE_AWARE_MARKETS.has(mkt) && parts.length >= 2 && parts[parts.length - 1].length === 2) {
        const stateSlug = usStateSlug(parts[parts.length - 1]);
        if (stateSlug) {
            return { region: stateSlug, city: parts.slice(0, -1).join('-'), hasUsState: true };
        }
    }

    // Full US state name alone ("New York", "Texas")
    if (STATE_AWARE_MARKETS.has(mkt) && US_STATE_ABBR[slug]) {
        return { region: slug, city: '', hasUsState: false };
    }

    // Bare city ("London", "Manchester")
    return { region: mkt, city: slug, hasUsState: false };
}

/** Candidate city slugs tried in order for a location (deduped). */
export function cityCandidates(location: string, market: string): string[] {
    const loc = resolveLocation(location, market);
    if (!loc) return [];
    const out = [loc.city];
    const cleaned = loc.city.replace(/-(city|town)$/, '');
    if (cleaned && cleaned !== loc.city) out.push(cleaned);
    const alt = loc.city === 'new-york' ? 'new-york-city' : loc.city === 'new-york-city' ? 'new-york' : '';
    if (alt) out.push(alt);
    return [...new Set(out.filter(Boolean))];
}

/** Build the directory listing URL for one candidate; null when unusable. */
export function buildListingUrl(opts: {
    category: string;
    location?: string;
    market?: string;
    region?: string;
}): string | null {
    const cat = slugify(opts.category);
    if (!cat) return null;
    const mkt = normalizeMarket(opts.market);
    const base = `https://www.bark.com/en/${mkt}/${cat}`;
    const loc = opts.location?.trim();
    if (!loc) return `${base}/`;
    if (opts.region) {
        return `${base}/${slugify(opts.region)}/${slugify(loc)}/`;
    }
    const resolved = resolveLocation(loc, mkt);
    if (!resolved) return `${base}/`;
    if (resolved.hasUsState) return `${base}/${resolved.region}/${resolved.city}/`;
    if (resolved.city) return `${base}/${resolved.city}/`;
    return `${base}/`;
}

export function absoluteUrl(href: string): string {
    if (!href) return '';
    if (href.startsWith('http')) return href;
    if (href.startsWith('//')) return 'https:' + href;
    try {
        return new URL(href, `https://www.bark.com`).toString();
    } catch {
        return href;
    }
}

/** Extract the short profile id (last path segment) from a profile URL. */
export function extractProfileId(url: string): string | undefined {
    const m = url.match(/\/(?:company|b)\/[^/]+\/([^/]+)\/?$/i);
    return m?.[1];
}

export function isProfileUrl(url: string): boolean {
    return /bark\.com\/en\/[a-z]{2}\/(?:company|b)\/[^/]+\/[^/]+/i.test(url);
}

/** Build the category resolution page URL (its own links name the leaf categories). */
export function buildCategoryDiscoveryUrl(market: string): string {
    return `https://www.bark.com/en/${normalizeMarket(market)}/services/`;
}
