/** Canonical address helpers for the directory's category + city catalog. */

export const SITE_ORIGIN = 'https://www.chamberofcommerce.com';
export const DIRECTORY_PATH = '/business-directory';

/** Human text → the directory's slug form. */
export function slugify(input: string): string {
    return input
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** Catalog path for a city, e.g. "california/los-angeles". */
export function cityPath(citySlug: string): string {
    const cleaned = citySlug
        .replace(/^\/+|\/+$/g, '')
        .replace(/^business-directory\//, '')
        .replace(/^united-states\//, '');
    return `${DIRECTORY_PATH}/${cleaned}`;
}

/** Absolute catalog URL for a city, a city + category path, or a listing page. */
export function directoryUrl(pathOrPathParts: string | string[]): string {
    const parts = (Array.isArray(pathOrPathParts) ? pathOrPathParts : [pathOrPathParts])
        .map((part) => part.replace(/^\/+|\/+$/g, ''))
        .filter(Boolean);
    if (!parts.length) return `${SITE_ORIGIN}${DIRECTORY_PATH}/`;
    return `${SITE_ORIGIN}${DIRECTORY_PATH}/${parts.join('/').replace(/^business-directory\//, '')}/`;
}

/** A page of a catalog listing, e.g. ?page=3. */
export function catalogPageUrl(baseUrl: string, page: number): string {
    if (page <= 1) return baseUrl;
    const url = new URL(baseUrl);
    url.searchParams.set('page', String(page));
    return url.toString();
}

/** Business page address for a known listing id. */
export function businessUrlForId(listingId: string): string {
    return `${SITE_ORIGIN}${DIRECTORY_PATH}/place/${listingId.trim()}`;
}

/** The catalog path segments inside a business page URL. */
export function categoryPathFromBusinessUrl(url: string): string[] {
    try {
        const segments = new URL(url).pathname.split('/').filter(Boolean);
        // business-directory / state / city / ...category... / <id>-<slug>
        return segments.slice(3, Math.max(3, segments.length - 1));
    } catch {
        return [];
    }
}

/** Numeric listing id out of any business URL. */
export function listingIdFromUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    const match = url.match(/\/(\d{5,})-[a-z0-9-]+\/?$/i) ?? url.match(/\/place\/(\d{5,})/i);
    return match ? match[1] : null;
}

/** Display label from a slug, e.g. "chamber-of-commerce" → "Chamber Of Commerce". */
export function titleFromSlug(slug: string): string {
    return slug
        .split(/[-/]/)
        .filter(Boolean)
        .map((part) => part.replace(/\b\w/g, (character) => character.toUpperCase()))
        .join(' ');
}

/** Location label for a catalog path, e.g. "California, Los Angeles". */
export function labelFromCitySlug(citySlug: string): string {
    return citySlug
        .split('/')
        .filter(Boolean)
        .map((part) => part.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
        .join(', ');
}
