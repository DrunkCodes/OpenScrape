/** Recognise what a pasted link points at, without touching any page. */

export type LinkTarget = 'pro' | 'category' | 'city' | 'unknown';

const RESERVED = new Set(['pro', 'service', 'k', 'p', 'pro-app', 'reviews']);

/** Path segments of a link, without scheme, query, or hash. */
export function pathSegments(value: string): string[] {
    const trimmed = value.trim();
    const withoutScheme = trimmed.replace(/^https?:\/\/[^/]+/i, '');
    return withoutScheme.split('?')[0].split('#')[0].split('/').filter(Boolean);
}

export function isProLink(value: string): boolean {
    const segments = pathSegments(value);
    return segments.includes('service') && Boolean(isProServiceId(value));
}

export function isProServiceId(value: string): string | null {
    const segments = pathSegments(value);
    const index = segments.lastIndexOf('service');
    return index >= 0 ? (segments[index + 1] ?? null) : null;
}

/** A city + category link, e.g. /ca/austin/handyman. */
export function classifyLink(value: string): LinkTarget {
    if (isProLink(value)) return 'pro';
    const segments = pathSegments(value);
    if (segments.length >= 3 && segments[0].length === 2 && !RESERVED.has(segments[2])) return 'category';
    if (segments.length === 2 && segments[0].length === 2) return 'city';
    return 'unknown';
}

/** City + category slug pair from a category link. */
export function cityCategoryFromLink(value: string): { stateSlug: string; citySlug: string; categorySlug: string } | null {
    const segments = pathSegments(value);
    if (segments.length < 3 || segments[0].length !== 2) return null;
    return { stateSlug: segments[0], citySlug: segments[1], categorySlug: segments[2] };
}

export function cityFromLink(value: string): { stateSlug: string; citySlug: string } | null {
    const segments = pathSegments(value);
    if (segments.length < 2 || segments[0].length !== 2) return null;
    return { stateSlug: segments[0], citySlug: segments[1] };
}

export function looksLikeUrl(value: string): boolean {
    return /^https?:\/\//i.test(value.trim());
}
