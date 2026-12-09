/**
 * Slug helpers — turn free-text categories and locations into the directory
 * identifiers the source uses. Ported from the proven Houzz scraper so search
 * precision is unchanged.
 */

/** Number of professionals returned in one result set. */
export const RESULT_SET_SIZE = 15;

function titleCaseToken(token: string): string {
    if (!token) return '';
    if (token.length <= 2 && /^[a-z]{2}$/i.test(token)) return token.toUpperCase();
    return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
}

/** "new-york-ny" | "New York, NY" | "Austin TX" → "New-York--NY" */
export function toLocationSlug(location: string | undefined | null): string {
    const raw = String(location ?? '').trim();
    if (!raw) return '';

    // Already in city--STATE form
    if (/--[A-Za-z]{2}$/.test(raw)) {
        const [cityPart, state] = raw.split('--');
        const city = cityPart
            .split(/[-\s]+/)
            .filter(Boolean)
            .map(titleCaseToken)
            .join('-');
        return `${city}--${state.toUpperCase()}`;
    }

    const normalized = raw.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();

    const dashParts = normalized.toLowerCase().split('-').filter(Boolean);
    if (dashParts.length >= 2 && dashParts[dashParts.length - 1].length === 2) {
        const state = dashParts[dashParts.length - 1].toUpperCase();
        const city = dashParts.slice(0, -1).map(titleCaseToken).join('-');
        return `${city}--${state}`;
    }

    const spaceParts = normalized.split(/\s+/).filter(Boolean);
    if (spaceParts.length >= 2 && spaceParts[spaceParts.length - 1].length === 2) {
        const state = spaceParts[spaceParts.length - 1].toUpperCase();
        const city = spaceParts.slice(0, -1).map(titleCaseToken).join('-');
        return `${city}--${state}`;
    }

    return normalized
        .split(/[\s-]+/)
        .filter(Boolean)
        .map(titleCaseToken)
        .join('-');
}

/** "Kitchen & Bath" → "kitchen-and-bath" */
export function toCategorySlug(category: string | undefined | null): string {
    return String(category ?? 'general-contractor')
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'general-contractor';
}

/** Directory address for one category + location pair. */
export function buildListingPath(category: string, location?: string | null): string {
    const categorySlug = toCategorySlug(category);
    const locationSlug = toLocationSlug(location);
    return locationSlug ? `/professionals/${categorySlug}/c/${locationSlug}` : `/professionals/${categorySlug}`;
}

/** Result-set start offset for a 1-based result set number. */
export function resultSetOffset(resultSet: number): number {
    return Math.max(0, (resultSet - 1) * RESULT_SET_SIZE);
}
