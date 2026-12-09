import type { NormalizedInput, PlaceRecord } from '../types.js';

export function applyPlaceFilters(place: PlaceRecord, input: NormalizedInput): boolean {
    if (input.minRating != null && (place.rating ?? 0) < input.minRating) return false;

    if (input.priceLevels.length && place.priceRange) {
        const normalized = place.priceRange.toLowerCase();
        const matches = input.priceLevels.some((level) => {
            const map: Record<string, string[]> = {
                free: ['free', '$0'],
                inexpensive: ['inexpensive', '$', 'cheap'],
                moderate: ['moderate', '$$'],
                expensive: ['expensive', '$$$'],
                very_expensive: ['very expensive', '$$$$', 'upscale'],
            };
            return (map[level] ?? []).some((token) => normalized.includes(token));
        });
        if (!matches) return false;
    }

    if (input.openNow && place.status) {
        const status = place.status.toLowerCase();
        if (status.includes('closed') && !status.includes('opens')) return false;
    }

    if (input.excludeClosed && place.status?.toLowerCase().includes('permanently closed')) return false;

    if (input.requirePhone && !place.phone) return false;
    if (input.requireWebsite && !place.website) return false;

    if (input.categoryFilter) {
        const needle = input.categoryFilter.toLowerCase();
        const haystack = [place.category, ...place.categories].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(needle)) return false;
    }

    if (input.leadMode) {
        if (input.leadRequirePhone && !place.phone) return false;
        if (input.leadRequireWebsite && !place.website) return false;
        if (input.leadMinRating != null && (place.rating ?? 0) < input.leadMinRating) return false;
    }

    return true;
}

export function dedupeKey(place: PlaceRecord): string {
    return place.placeId ?? place.dataId ?? `${place.title ?? ''}|${place.address ?? ''}`;
}