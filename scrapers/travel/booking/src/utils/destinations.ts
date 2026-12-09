/**
 * Turn a user-facing destination (city, country, or a full destination link)
 * into a canonical address plus its scope.
 */
import { BASE_URL, COUNTRY_NAME_TO_CODE, KNOWN_CITIES } from '../config/constants.js';

export interface ResolvedDestination {
    /** Human-readable label stored on every record. */
    label: string;
    scope: 'city' | 'country' | 'custom';
    /** Canonical address for this destination. */
    url: string;
}

/** Strip accents, punctuation and whitespace into a URL-safe slug. */
export function slugify(value: string): string {
    return value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

function titleCase(value: string): string {
    return value
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
}

function guessCountryCode(text: string): string {
    const lower = text.toLowerCase();
    for (const [name, code] of Object.entries(COUNTRY_NAME_TO_CODE)) {
        if (lower.includes(name)) return code;
    }
    return 'us';
}

function resolveCustomUrl(raw: string): ResolvedDestination | null {
    let parsed: URL;
    try {
        parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    } catch {
        return null;
    }
    if (!/(^|\.)booking\.com$/i.test(parsed.hostname)) return null;

    const segments = parsed.pathname.split('/').filter(Boolean);
    const [kind, countryCode, slug] = segments;
    if (!countryCode || countryCode.length !== 2) return null;

    if (kind === 'country') {
        return {
            label: titleCase(slug ? slug.replace(/\.html$/, '') : countryCode),
            scope: 'country',
            url: `${BASE_URL}/country/${countryCode.toLowerCase()}.html`,
        };
    }
    if (kind === 'city' || kind === 'region' || kind === 'landmark' || kind === 'airport') {
        if (!slug) return null;
        const cleanSlug = slug.replace(/\.html$/, '');
        return {
            label: titleCase(cleanSlug.replace(/-/g, ' ')),
            scope: kind === 'city' ? 'city' : 'custom',
            url: `${BASE_URL}/${kind}/${countryCode.toLowerCase()}/${cleanSlug}.html`,
        };
    }
    return null;
}

export function resolveDestination(input: string): ResolvedDestination {
    const raw = input.trim();

    const custom = resolveCustomUrl(raw);
    if (custom) return custom;

    const normalized = raw.toLowerCase();
    const countryCode = COUNTRY_NAME_TO_CODE[normalized];
    if (countryCode) {
        return { label: titleCase(raw), scope: 'country', url: `${BASE_URL}/country/${countryCode}.html` };
    }

    const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
    const cityName = parts[0] ?? raw;
    const countryPart = parts[1] ?? '';

    const known = KNOWN_CITIES[normalized] ?? KNOWN_CITIES[cityName.toLowerCase()];
    const cc = known
        ? known.countryCode
        : countryPart
          ? (COUNTRY_NAME_TO_CODE[countryPart.toLowerCase()] ?? countryPart.toLowerCase().slice(0, 2))
          : guessCountryCode(raw);

    const slug = known?.slug ?? slugify(cityName);
    const label = titleCase(cityName) + (countryPart ? `, ${titleCase(countryPart)}` : '');

    return { label, scope: 'city', url: `${BASE_URL}/city/${cc}/${slug}.html` };
}
