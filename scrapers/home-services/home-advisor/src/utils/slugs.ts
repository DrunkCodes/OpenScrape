/** Category + location slug helpers for the directory source. Ported from LeadzKit. */

const STATE_ABBR: Record<string, string> = {
    alabama: 'al',
    alaska: 'ak',
    arizona: 'az',
    arkansas: 'ar',
    california: 'ca',
    colorado: 'co',
    connecticut: 'ct',
    delaware: 'de',
    florida: 'fl',
    georgia: 'ga',
    hawaii: 'hi',
    idaho: 'id',
    illinois: 'il',
    indiana: 'in',
    iowa: 'ia',
    kansas: 'ks',
    kentucky: 'ky',
    louisiana: 'la',
    maine: 'me',
    maryland: 'md',
    massachusetts: 'ma',
    michigan: 'mi',
    minnesota: 'mn',
    mississippi: 'ms',
    missouri: 'mo',
    montana: 'mt',
    nebraska: 'ne',
    nevada: 'nv',
    'new-hampshire': 'nh',
    'new-jersey': 'nj',
    'new-mexico': 'nm',
    'new-york': 'ny',
    'north-carolina': 'nc',
    'north-dakota': 'nd',
    ohio: 'oh',
    oklahoma: 'ok',
    oregon: 'or',
    pennsylvania: 'pa',
    'rhode-island': 'ri',
    'south-carolina': 'sc',
    'south-dakota': 'sd',
    tennessee: 'tn',
    texas: 'tx',
    utah: 'ut',
    vermont: 'vt',
    virginia: 'va',
    washington: 'wa',
    'west-virginia': 'wv',
    wisconsin: 'wi',
    wyoming: 'wy',
    'district-of-columbia': 'dc',
};

const ABBR_TO_NAME: Record<string, string> = Object.fromEntries(
    Object.entries(STATE_ABBR).map(([name, abbr]) => [abbr, name]),
);

/** Friendly category aliases → directory category slug */
const CATEGORY_ALIASES: Record<string, string> = {
    roofing: 'roofing',
    roofers: 'roofing',
    roofer: 'roofing',
    plumbing: 'plumbing',
    plumber: 'plumbing',
    plumbers: 'plumbing',
    hvac: 'hvac',
    'air-conditioning': 'hvac',
    'heating-and-air-conditioning': 'hvac',
    heating: 'hvac',
    'general-contractor': 'general-contractors',
    'general-contractors': 'general-contractors',
    contractor: 'general-contractors',
    contractors: 'general-contractors',
    electrical: 'electricians',
    electrician: 'electricians',
    electricians: 'electricians',
    painting: 'painters',
    painter: 'painters',
    painters: 'painters',
    landscaping: 'landscaping',
    landscaper: 'landscaping',
    flooring: 'flooring',
    'flooring-and-carpeting': 'flooring',
    cleaning: 'house-cleaning',
    'house-cleaning': 'house-cleaning',
    maid: 'house-cleaning',
    handyman: 'handyman',
    remodeling: 'remodeling',
    bathroom: 'bathroom-remodeling',
    'bathroom-remodeling': 'bathroom-remodeling',
    kitchen: 'kitchen-remodeling',
    'kitchen-remodeling': 'kitchen-remodeling',
    windows: 'windows',
    siding: 'siding',
    concrete: 'concrete',
    fencing: 'fencing',
    fence: 'fencing',
    tree: 'tree-service',
    'tree-service': 'tree-service',
    pest: 'pest-control',
    'pest-control': 'pest-control',
    moving: 'movers',
    movers: 'movers',
};

export function slugify(s: string): string {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export function toCategorySlug(category: string): string {
    const raw = slugify(category);
    return CATEGORY_ALIASES[raw] || raw || 'general-contractors';
}

export interface ParsedLocation {
    citySlug: string;
    stateAbbr: string;
    cityToken: string;
    stateToken: string;
    display: string;
}

/**
 * Parse "Austin, TX" | "austin-tx" | "New York NY" | "new-york-ny"
 */
export function parseLocation(location: string): ParsedLocation | null {
    if (!location || !String(location).trim()) return null;
    const raw = String(location).trim();

    // "City, ST" or "City ST"
    const m = raw.match(/^(.+?)[,\s]+([A-Za-z]{2})$/);
    if (m) {
        const city = m[1].trim();
        const st = m[2].toLowerCase();
        return {
            citySlug: slugify(city),
            stateAbbr: st,
            cityToken: city.replace(/\s+/g, '_').replace(/[^A-Za-z0-9_]/g, ''),
            stateToken: st.toUpperCase(),
            display: `${titleCase(city)}, ${st.toUpperCase()}`,
        };
    }

    // dash form city-st
    const parts = slugify(raw).split('-').filter(Boolean);
    if (parts.length >= 2 && parts[parts.length - 1].length === 2) {
        const st = parts[parts.length - 1];
        const cityParts = parts.slice(0, -1);
        const citySlug = cityParts.join('-');
        const cityDisplay = cityParts.map(titleCase).join(' ');
        return {
            citySlug,
            stateAbbr: st,
            cityToken: cityParts.map((p) => titleCase(p)).join('_'),
            stateToken: st.toUpperCase(),
            display: `${cityDisplay}, ${st.toUpperCase()}`,
        };
    }

    // state name at end
    const slug = slugify(raw);
    for (const [name, abbr] of Object.entries(STATE_ABBR)) {
        if (slug.endsWith('-' + name) || slug === name) {
            const citySlug = slug.replace(new RegExp(`-?${name}$`), '').replace(/-+$/, '');
            if (citySlug) {
                return {
                    citySlug,
                    stateAbbr: abbr,
                    cityToken: citySlug.split('-').map(titleCase).join('_'),
                    stateToken: abbr.toUpperCase(),
                    display: `${citySlug.split('-').map(titleCase).join(' ')}, ${abbr.toUpperCase()}`,
                };
            }
        }
    }

    // fallback: city only, no state
    return {
        citySlug: slugify(raw),
        stateAbbr: '',
        cityToken: slugify(raw).split('-').map(titleCase).join('_'),
        stateToken: '',
        display: titleCase(raw),
    };
}

function titleCase(s: string): string {
    return s
        .split(/[\s_-]+/)
        .filter(Boolean)
        .map((w) => (w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
        .join(' ');
}

export function listUrl(category: string, location: string, page = 1): string | null {
    const cat = toCategorySlug(category);
    const loc = parseLocation(location);
    if (!loc || !loc.stateAbbr) return null;
    const base = `https://www.angi.com/companylist/us/${loc.stateAbbr}/${loc.citySlug}/${cat}.htm`;
    return page > 1 ? `${base}?page=${page}` : base;
}

/** General city directory (supplements thin category pages). */
export function cityDirectoryUrl(location: string): string | null {
    const loc = parseLocation(location);
    if (!loc || !loc.stateToken) return null;
    return `https://www.homeadvisor.com/c.${loc.cityToken}.${loc.stateToken}.html`;
}

export function absoluteUrl(href: string, base = 'https://www.angi.com'): string {
    if (!href) return '';
    if (href.startsWith('http')) return href;
    if (href.startsWith('//')) return 'https:' + href;
    try {
        return new URL(href, base).toString();
    } catch {
        return href;
    }
}

export function extractProId(url: string): string | undefined {
    const m = url.match(/-reviews-(\d+)\.htm/i) || url.match(/\.(\d+)\.html/);
    return m?.[1];
}

export { ABBR_TO_NAME, STATE_ABBR };
