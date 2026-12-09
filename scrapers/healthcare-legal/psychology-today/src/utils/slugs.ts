/** Psychology Today URL helpers: /us/therapists/{st}/{city} (ported from LeadzKit). */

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

export function slugify(s: string): string {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export function parseLocation(location: string): { state: string; city: string } | null {
    if (!location?.trim()) return null;
    const raw = location.trim();

    // "New York, NY"
    const m = raw.match(/^(.+?)[,\s]+([A-Za-z]{2})$/);
    if (m) {
        return { city: slugify(m[1]), state: m[2].toLowerCase() };
    }

    // new-york-ny
    const parts = slugify(raw).split('-').filter(Boolean);
    if (parts.length >= 2 && parts[parts.length - 1].length === 2) {
        return {
            city: parts.slice(0, -1).join('-'),
            state: parts[parts.length - 1],
        };
    }

    // "New York New York" with full state name
    for (const [name, abbr] of Object.entries(STATE_ABBR)) {
        const slug = slugify(raw);
        if (slug.endsWith('-' + name) || slug.endsWith(name)) {
            const city = slug.replace(new RegExp(`-?${name}$`), '').replace(/-+$/, '');
            if (city) return { city, state: abbr };
        }
    }

    return { city: slugify(raw), state: '' };
}

export function toCategory(category?: string): 'therapists' | 'psychiatrists' {
    const c = slugify(category || 'therapists');
    if (c.includes('psychiatr')) return 'psychiatrists';
    return 'therapists';
}

/** Build a directory listing URL for a location (null when unparseable). */
export function buildListingUrl(opts: {
    category?: string;
    specialty?: string;
    location: string;
    page?: number;
}): string | null {
    const loc = parseLocation(opts.location);
    if (!loc || !loc.state || !loc.city) return null;
    const cat = toCategory(opts.category);
    const specialty = opts.specialty ? slugify(opts.specialty) : '';
    let path = `https://www.psychologytoday.com/us/${cat}/${loc.state}/${loc.city}`;
    const params = new URLSearchParams();
    if (specialty) params.set('category', specialty);
    if (opts.page && opts.page > 1) params.set('page', String(opts.page));
    const q = params.toString();
    return q ? `${path}?${q}` : path;
}

export function absoluteUrl(href: string): string {
    if (!href) return '';
    if (href.startsWith('http')) return href;
    if (href.startsWith('//')) return 'https:' + href;
    try {
        return new URL(href, 'https://www.psychologytoday.com').toString();
    } catch {
        return href;
    }
}

export function extractProfileId(url: string): string | undefined {
    const m = url.match(/\/(\d{4,})(?:\?|$)/);
    return m?.[1];
}

export function isProfileUrl(url: string): boolean {
    return /psychologytoday\.com\/us\/(?:therapists|psychiatrists)\/[^/]+-\w{2}\/\d+/i.test(url);
}
