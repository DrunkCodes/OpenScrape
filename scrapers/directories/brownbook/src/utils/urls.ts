/**
 * Brownbook URL helpers.
 *
 * Company pages: /business/{id}/{slug}. Search tasks carry a keyword plus an
 * optional city and country; the client passes them to the directory, which
 * ranks name matches for that market.
 */

const BASE = 'https://brownbook.net';

/** Country names (and common variants) → directory country codes. */
const COUNTRY_CODES: Record<string, string> = {
    'united states': 'us',
    usa: 'us',
    us: 'us',
    'united kingdom': 'gb',
    uk: 'gb',
    'great britain': 'gb',
    england: 'gb',
    gb: 'gb',
    germany: 'de',
    deutschland: 'de',
    de: 'de',
    australia: 'au',
    au: 'au',
    canada: 'ca',
    ca: 'ca',
    france: 'fr',
    fr: 'fr',
    ireland: 'ie',
    ie: 'ie',
    'new zealand': 'nz',
    nz: 'nz',
    spain: 'es',
    es: 'es',
    italy: 'it',
    it: 'it',
    netherlands: 'nl',
    nl: 'nl',
    belgium: 'be',
    be: 'be',
    switzerland: 'ch',
    ch: 'ch',
    austria: 'at',
    at: 'at',
    sweden: 'se',
    se: 'se',
    norway: 'no',
    no: 'no',
    denmark: 'dk',
    dk: 'dk',
    finland: 'fi',
    fi: 'fi',
    poland: 'pl',
    pl: 'pl',
    portugal: 'pt',
    pt: 'pt',
    greece: 'gr',
    gr: 'gr',
    india: 'in',
    in: 'in',
    singapore: 'sg',
    sg: 'sg',
    malaysia: 'my',
    my: 'my',
    philippines: 'ph',
    ph: 'ph',
    'south africa': 'za',
    za: 'za',
    mexico: 'mx',
    mx: 'mx',
    brazil: 'br',
    br: 'br',
    japan: 'jp',
    jp: 'jp',
    worldwide: '',
    global: '',
    all: '',
};

/**
 * Resolve a free-text country to the directory country code.
 * Returns '' when the input names no specific country (worldwide).
 */
export function countryCodeFor(country: string): string {
    const raw = (country || '').trim().toLowerCase();
    if (!raw) return '';
    if (COUNTRY_CODES[raw] !== undefined) return COUNTRY_CODES[raw]!;
    if (/^[a-z]{2}$/.test(raw)) return raw;
    return '';
}

export function slugify(s: string): string {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** Make any path or absolute Brownbook link absolute. */
export function absoluteUrl(raw: string): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    return `${BASE}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

/** Canonical company URL for a business id + slug. */
export function businessUrl(id: string | number, slug?: string): string {
    const clean = slugify(slug || '') || 'business';
    return `${BASE}/business/${id}/${clean}`;
}

/** Extract the business id from /business/{id}/{slug}. */
export function extractBusinessId(url: string): string | null {
    const m = String(url || '').match(/\/business\/(\d+)(?:\/|$|\?)/i);
    return m ? m[1]! : null;
}

export function isBusinessUrl(url: string): boolean {
    return /brownbook\.net\/business\/\d+/i.test(url);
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
