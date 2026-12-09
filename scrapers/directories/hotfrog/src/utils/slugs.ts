/** Location + keyword helpers for the Hotfrog directory. */

const DOMAIN_BY_COUNTRY: Record<string, string> = {
    US: 'www.hotfrog.com',
    UK: 'www.hotfrog.co.uk',
    GB: 'www.hotfrog.co.uk',
    CA: 'www.hotfrog.ca',
    AU: 'www.hotfrog.com.au',
    NZ: 'www.hotfrog.co.nz',
    IE: 'www.hotfrog.ie',
    IN: 'www.hotfrog.in',
};

export function domainForCountry(country?: string): string {
    const key = String(country || 'US').trim().toUpperCase();
    return DOMAIN_BY_COUNTRY[key] || 'www.hotfrog.com';
}

export function normalizeCountry(country?: string): string {
    const key = String(country || 'US').trim().toUpperCase();
    if (key === 'GB') return 'UK';
    if (DOMAIN_BY_COUNTRY[key]) return key === 'GB' ? 'UK' : key;
    return 'US';
}

export function slugify(s: string): string {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function titleCaseWord(w: string): string {
    if (!w) return w;
    if (w.length <= 2) return w.toUpperCase();
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

export interface ParsedLocation {
    /** Path slug, e.g. "Austin-TX" or "us". */
    slug: string;
    /** Display label, e.g. "Austin, TX" or "US". */
    display: string;
    national: boolean;
}

/**
 * Parse "Austin, TX" | "Austin TX" | "Austin-TX" | "US" | "United States".
 * City searches require a state; anything national maps to "us".
 */
export function parseLocation(location: string): ParsedLocation | null {
    const raw = String(location || '').trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (lower === 'us' || lower === 'usa' || lower === 'united states' || lower === 'united-states') {
        return { slug: 'us', display: 'US', national: true };
    }

    // "City, ST" or "City ST"
    const m = raw.match(/^(.+?)[,\s]+([A-Za-z]{2})$/);
    if (m) {
        const city = m[1].trim().replace(/\s+/g, ' ');
        const st = m[2].toUpperCase();
        if (!city) return null;
        const citySlug = city
            .split(/[\s_]+/)
            .map((w) => titleCaseWord(w.replace(/[^A-Za-z0-9]/g, '')))
            .filter(Boolean)
            .join('-');
        if (!citySlug) return null;
        return { slug: `${citySlug}-${st}`, display: `${city}, ${st}`, national: false };
    }

    // dash form "austin-tx" / "new-york-ny"
    const parts = slugify(raw).split('-').filter(Boolean);
    if (parts.length >= 2 && parts[parts.length - 1].length === 2) {
        const st = parts[parts.length - 1].toUpperCase();
        const cityParts = parts.slice(0, -1).map(titleCaseWord);
        const citySlug = cityParts.join('-');
        return { slug: `${citySlug}-${st}`, display: `${cityParts.join(' ')}, ${st}`, national: false };
    }

    return null;
}

/** Keyword path slug — passed through as typed (lowercase, hyphenated). */
export function toKeywordSlug(keyword: string): string {
    return slugify(keyword) || 'business';
}

export function searchUrl(country: string, location: string, keyword: string, page = 1): string | null {
    const loc = parseLocation(location);
    if (!loc) return null;
    const kw = toKeywordSlug(keyword);
    const domain = domainForCountry(country);
    return `https://${domain}/search/${loc.slug}/${kw}/${Math.max(1, page)}`;
}

export function absoluteUrl(href: string, domain = 'www.hotfrog.com'): string {
    if (!href) return '';
    if (href.startsWith('http')) return href;
    if (href.startsWith('//')) return `https:${href}`;
    try {
        return new URL(href, `https://${domain}`).toString();
    } catch {
        return href;
    }
}

/** First /company/ segment is the opaque listing id. */
export function extractBusinessId(url: string): string | undefined {
    const m = url.match(/\/company\/([^/?#]+)/i);
    return m?.[1];
}

export function isHotfrogProfileUrl(url: string): boolean {
    return /hotfrog\./i.test(url) && /\/company\//i.test(url);
}
