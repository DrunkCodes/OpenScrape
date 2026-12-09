/** Location + URL helpers for the Angi pro directory. */

const STATE_ABBR: Record<string, string> = {
    alabama: 'al', alaska: 'ak', arizona: 'az', arkansas: 'ar', california: 'ca',
    colorado: 'co', connecticut: 'ct', delaware: 'de', florida: 'fl', georgia: 'ga',
    hawaii: 'hi', idaho: 'id', illinois: 'il', indiana: 'in', iowa: 'ia',
    kansas: 'ks', kentucky: 'ky', louisiana: 'la', maine: 'me', maryland: 'md',
    massachusetts: 'ma', michigan: 'mi', minnesota: 'mn', mississippi: 'ms', missouri: 'mo',
    montana: 'mt', nebraska: 'ne', nevada: 'nv', 'new-hampshire': 'nh', 'new-jersey': 'nj',
    'new-mexico': 'nm', 'new-york': 'ny', 'north-carolina': 'nc', 'north-dakota': 'nd', ohio: 'oh',
    oklahoma: 'ok', oregon: 'or', pennsylvania: 'pa', 'rhode-island': 'ri', 'south-carolina': 'sc',
    'south-dakota': 'sd', tennessee: 'tn', texas: 'tx', utah: 'ut', vermont: 'vt',
    virginia: 'va', washington: 'wa', 'west-virginia': 'wv', wisconsin: 'wi', wyoming: 'wy',
    'district-of-columbia': 'dc',
};

const ABBR_TO_NAME: Record<string, string> = Object.fromEntries(
    Object.entries(STATE_ABBR).map(([name, abbr]) => [abbr, name.replace(/-/g, ' ')]),
);

const ABBR_SET = new Set(Object.values(STATE_ABBR));

export const SITE_ORIGIN = 'https://www.angi.com';

export function slugify(value: string): string {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function titleCase(value: string): string {
    return value
        .split(/[\s_-]+/)
        .filter(Boolean)
        .map((word) => (word.length <= 2 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
        .join(' ');
}

export interface ParsedLocation {
    /** Directory city slug, e.g. "austin". */
    citySlug: string;
    /** Two-letter state code, e.g. "tx". */
    stateAbbr: string;
    /** Human label, e.g. "Austin, TX". */
    display: string;
}

/**
 * Read "Austin, TX" | "austin-tx" | "New York NY" | "new-york-ny".
 * The state is required — the directory is addressed by city + state.
 */
export function parseLocation(location: string): ParsedLocation | null {
    if (!location || !String(location).trim()) return null;
    const raw = String(location).trim();

    // "City, ST" or "City ST"
    const cityState = raw.match(/^(.+?)[,\s]+([A-Za-z]{2})$/);
    if (cityState) {
        const city = cityState[1].trim();
        const abbr = cityState[2].toLowerCase();
        if (!ABBR_SET.has(abbr)) return null;
        const citySlug = slugify(city);
        if (!citySlug) return null;
        return { citySlug, stateAbbr: abbr, display: `${titleCase(city)} ${abbr.toUpperCase()}` };
    }

    // "austin-tx"
    const parts = slugify(raw).split('-').filter(Boolean);
    if (parts.length >= 2) {
        const abbr = parts[parts.length - 1];
        if (ABBR_SET.has(abbr)) {
            const cityParts = parts.slice(0, -1);
            const citySlug = cityParts.join('-');
            if (citySlug) {
                return {
                    citySlug,
                    stateAbbr: abbr,
                    display: `${cityParts.map(titleCase).join(' ')}, ${abbr.toUpperCase()}`,
                };
            }
        }
    }

    // Trailing full state name: "austin texas" / "austin-texas"
    const slug = slugify(raw);
    for (const [name, abbr] of Object.entries(STATE_ABBR)) {
        if (slug === name) continue;
        if (slug.endsWith(`-${name}`) || slug.endsWith(` ${name}`)) {
            const citySlug = slug.slice(0, slug.length - name.length).replace(/-+$/, '');
            if (citySlug) {
                return {
                    citySlug,
                    stateAbbr: abbr,
                    display: `${citySlug.split('-').map(titleCase).join(' ')}, ${abbr.toUpperCase()}`,
                };
            }
        }
    }

    return null;
}

/** Human label for a state code, used in warnings only. */
export function stateName(abbr: string): string {
    return ABBR_TO_NAME[abbr.toLowerCase()] ?? abbr.toUpperCase();
}

/** Trade + city listing page, optionally paginated. */
export function tradePageUrl(location: ParsedLocation, categorySlug: string, page = 1): string {
    const base = `${SITE_ORIGIN}/companylist/us/${location.stateAbbr}/${location.citySlug}/${categorySlug}.htm`;
    return page > 1 ? `${base}?page=${page}` : base;
}

/** The city's trade index — used when a keyword needs resolving. */
export function cityIndexUrl(location: ParsedLocation): string {
    return `${SITE_ORIGIN}/companylist/us/${location.stateAbbr}/${location.citySlug}/`;
}

/** The published list of every trade the directory serves. */
export function categoryIndexUrl(): string {
    return `${SITE_ORIGIN}/nearme/`;
}

/** Turn a relative directory link into an absolute one. */
export function absoluteUrl(href: string): string {
    if (!href) return '';
    if (href.startsWith('http')) return href;
    if (href.startsWith('//')) return `https:${href}`;
    try {
        return new URL(href, SITE_ORIGIN).toString();
    } catch {
        return href;
    }
}

/** Stable business id from a profile link, e.g. "...-reviews-279613.htm" → "279613". */
export function extractProId(url: string): string | null {
    return url.match(/-reviews-(\d+)\.htm/i)?.[1] ?? null;
}

/** True when a link or id addresses a published business profile. */
export function isProfileUrl(url: string): boolean {
    return /angi\.com\/companylist\/us\/[a-z]{2}\/[a-z0-9-]+\/[^/]+-reviews-\d+\.htm/i.test(url);
}

export function isSupportedUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return /(^|\.)angi\.com$/i.test(parsed.hostname);
    } catch {
        return false;
    }
}
