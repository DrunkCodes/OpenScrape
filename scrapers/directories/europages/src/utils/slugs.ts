/**
 * Europages addressing helpers.
 *
 * Turns what a user types (a product or service term, and optionally a European
 * market) into the exact shapes the directory uses, so a search task always
 * lands on a real result page, and a pasted company link or id always resolves
 * back to the same company.
 */

export const EUROPAGES_ORIGIN = 'https://www.europages.co.uk';

/**
 * Markets the directory serves as a first-class country page, each verified
 * live. A term + market pair is the primary way buyers narrow a search on
 * Europages. Values are the directory's own country path segment.
 */
const COUNTRY_SLUGS: Record<string, string> = {
    germany: 'germany',
    france: 'france',
    italy: 'italy',
    spain: 'spain',
    netherlands: 'netherlands',
    belgium: 'belgium',
    austria: 'austria',
    switzerland: 'switzerland',
    sweden: 'sweden',
    denmark: 'denmark',
    norway: 'norway',
    finland: 'finland',
    ireland: 'ireland',
    greece: 'greece',
    romania: 'romania',
    hungary: 'hungary',
    bulgaria: 'bulgaria',
    croatia: 'croatia',
    slovakia: 'slovakia',
    slovenia: 'slovenia',
    estonia: 'estonia',
    latvia: 'latvia',
    lithuania: 'lithuania',
    serbia: 'serbia',
    ukraine: 'ukraine',
    poland: 'poland',
    portugal: 'portugal',
    turkey: 'turkey',
    luxembourg: 'luxembourg',
    iceland: 'iceland',
    malta: 'malta',
    cyprus: 'cyprus',
    albania: 'albania',
    moldova: 'moldova',
    'united kingdom': 'united kingdom',
    'north macedonia': 'north macedonia',
    'bosnia and herzegovina': 'bosnia and herzegovina',
};

/** Two-letter codes accepted as a market, mapped to the same country pages. */
const COUNTRY_CODES: Record<string, string> = {
    DE: 'germany',
    FR: 'france',
    IT: 'italy',
    ES: 'spain',
    NL: 'netherlands',
    BE: 'belgium',
    AT: 'austria',
    CH: 'switzerland',
    SE: 'sweden',
    DK: 'denmark',
    NO: 'norway',
    FI: 'finland',
    IE: 'ireland',
    GR: 'greece',
    RO: 'romania',
    HU: 'hungary',
    BG: 'bulgaria',
    HR: 'croatia',
    SK: 'slovakia',
    SI: 'slovenia',
    EE: 'estonia',
    LV: 'latvia',
    LT: 'lithuania',
    RS: 'serbia',
    UA: 'ukraine',
    PL: 'poland',
    PT: 'portugal',
    TR: 'turkey',
    LU: 'luxembourg',
    IS: 'iceland',
    MT: 'malta',
    CY: 'cyprus',
    AL: 'albania',
    MD: 'moldova',
    GB: 'united kingdom',
    UK: 'united kingdom',
    MK: 'north macedonia',
    BA: 'bosnia and herzegovina',
};

/** Everyday market spellings people actually type. */
const COUNTRY_ALIASES: Record<string, string> = {
    holland: 'netherlands',
    'the netherlands': 'netherlands',
    uk: 'united kingdom',
    'great britain': 'united kingdom',
    britain: 'united kingdom',
    england: 'united kingdom',
    scotland: 'united kingdom',
    wales: 'united kingdom',
    turkiye: 'turkey',
    türkiye: 'turkey',
    'bosnia': 'bosnia and herzegovina',
    macedonia: 'north macedonia',
    'republic of moldova': 'moldova',
};

/** Collapse whitespace and strip a redundant country suffix. */
export function normalizeTerm(input: string): string {
    return String(input ?? '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Lowercase, accent-free, hyphen-joined path segment for a search term. */
export function keywordSlug(input: string): string {
    return normalizeTerm(input)
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * Resolve a market to the directory's own country path segment.
 * Returns null when the market is unknown — the caller then searches all of
 * Europe rather than pretending a filter was applied.
 */
export function resolveCountrySlug(input: string | null | undefined): { slug: string; label: string } | null {
    const raw = normalizeTerm(String(input ?? ''));
    if (!raw) return null;
    const lower = raw.toLowerCase();
    const code = COUNTRY_CODES[raw.toUpperCase()];
    const slug = COUNTRY_SLUGS[lower] ?? COUNTRY_ALIASES[lower] ?? code ?? null;
    if (!slug) return null;
    return { slug, label: lower };
}

/** Path segment encoding: spaces are escaped, hyphens and words are kept. */
function segment(value: string): string {
    return encodeURIComponent(value);
}

/**
 * Result page for a term, optionally narrowed to one European market.
 * Page 1 has no page segment; later pages insert `pg-N`.
 */
export function categoryUrl(term: string, countrySlug: string | null, pageIndex = 0): string {
    const slug = keywordSlug(term);
    const country = countrySlug ? `${segment(countrySlug)}/` : '';
    const page = pageIndex > 0 ? `pg-${pageIndex + 1}/` : '';
    return `${EUROPAGES_ORIGIN}/companies/${country}${page}${segment(slug)}.html`;
}

/** Absolute directory URL from a relative link on the directory itself. */
export function absoluteUrl(href: string | null | undefined): string | null {
    const raw = String(href ?? '').trim();
    if (!raw) return null;
    try {
        const url = new URL(raw, EUROPAGES_ORIGIN);
        return url.toString();
    } catch {
        return null;
    }
}

/**
 * Is this a link on the directory itself? Only the directory's own domains
 * count — a look-alike host that merely contains the word does not.
 */
export function isEuropagesUrl(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
        return /^europages\.(?:co\.uk|com\.tr|com|[a-z]{2})$/.test(host);
    } catch {
        return false;
    }
}

/** Pull a stable company id out of any company link (current or classic form). */
export function extractCompanyId(input: string): string | null {
    const raw = String(input ?? '').trim();
    if (!raw) return null;
    try {
        const path = new URL(raw, EUROPAGES_ORIGIN).pathname.replace(/\/+$/, '');
        // Modern links carry a readable slug before the id; an id-only address
        // (`/en/company/-20121348`) has none.
        const modern = path.match(/\/en\/company\/(?:[^/]*-)?(\d{4,})$/i);
        if (modern) return modern[1];
        const classic = path.match(/^\/([^/]+)\/([^/]+)\.html$/i);
        if (classic) return classic[2];
    } catch {
        /* fall through to the bare-id path below */
    }
    const bare = raw.replace(/[?#].*$/, '');
    if (/^[A-Z]{0,3}\d{4,}(-\d{4,})?$/i.test(bare)) return bare;
    return null;
}

/** Which kind of Europages page is this link? */
export function classifyEuropagesUrl(url: string): 'company' | 'search' | null {
    if (!isEuropagesUrl(url)) return null;
    try {
        const path = new URL(url).pathname;
        // Result pages always live under the directory's own listing path.
        if (/^\/companies\//i.test(path)) return 'search';
        if (/^\/en\/company\//i.test(path)) return 'company';
        // Classic company links: /COMPANY-NAME/CODE.html
        if (/^\/[^/]+\/[^/]+\.html$/i.test(path)) return 'company';
        return null;
    } catch {
        return null;
    }
}

/**
 * Resolve any accepted company input (link or numeric id) to a canonical link.
 * A company id on its own is enough: the directory serves the same profile for
 * an id-only address as it does for the full link.
 */
export function toCompanyUrl(input: string): string | null {
    const raw = String(input ?? '').trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) return isEuropagesUrl(raw) ? raw : null;
    const digits = raw.replace(/[^\d]/g, '');
    if (/^\d{4,}$/.test(digits) && digits === raw.replace(/^#/, '')) {
        return `${EUROPAGES_ORIGIN}/en/company/-${digits}`;
    }
    return null;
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
    if (host.endsWith('youtube.com') || host.endsWith('youtu.be')) return 'youtube';
    if (host.endsWith('tiktok.com')) return 'tiktok';
    if (host.endsWith('pinterest.com')) return 'pinterest';
    if (host.endsWith('whatsapp.com')) return 'whatsapp';
    return null;
}

/** A numeric company id on its own (the number at the end of a company link). */
export function isLikelyCompanyId(input: string): boolean {
    return /^\d{4,}$/.test(String(input ?? '').trim());
}

interface CompanyIdentity {
    /** Numeric id at the end of a current-form link. */
    numericId: string | null;
    /** Provider code carried by a classic link. */
    code: string | null;
    /** Readable company name slug, independent of link form. */
    slug: string;
}

function nameSlug(value: string): string {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** Break a company link down into the identifiers that survive across link forms. */
function companyIdentity(url: string): CompanyIdentity {
    const empty: CompanyIdentity = { numericId: null, code: null, slug: '' };
    let path: string;
    try {
        path = new URL(url, EUROPAGES_ORIGIN).pathname;
    } catch {
        return empty;
    }

    const modern = path.match(/\/en\/company\/(.+)$/i);
    if (modern) {
        const segment = decodeURIComponent(modern[1]);
        const id = segment.match(/(\d{4,})$/);
        const name = id ? segment.slice(0, segment.length - id[1].length) : segment;
        return { numericId: id?.[1] ?? null, code: null, slug: nameSlug(name) };
    }

    const classic = path.match(/^\/([^/]+)\/([^/]+)\.html$/i);
    if (classic) {
        return { numericId: null, code: classic[2].toLowerCase(), slug: nameSlug(decodeURIComponent(classic[1])) };
    }

    return empty;
}

/**
 * Did a requested company link really resolve to that company?
 *
 * A link that no longer exists can still answer with a fallback page for an
 * unrelated company, and the same company carries a different identifier in the
 * current link form than in the classic one — so identity is compared across
 * every identifier the link forms share.
 */
export function companyIdentityMatches(
    requestUrl: string,
    canonicalUrl: string | null | undefined,
): boolean {
    if (!canonicalUrl) return false;
    const requested = companyIdentity(requestUrl);
    const canonical = companyIdentity(canonicalUrl);

    if (requested.numericId && canonical.numericId && requested.numericId === canonical.numericId) return true;
    if (requested.code && canonical.code && requested.code === canonical.code) return true;
    if (requested.slug && canonical.slug && requested.slug === canonical.slug) return true;
    return false;
}
