import type { NormalizedInput, PropertyRecord } from '../types.js';

/** Returns true when a property passes the active filters. */
export function applyFilters(record: PropertyRecord, input: NormalizedInput): boolean {
    if (input.minStarRating !== null && (record.starRating ?? -1) < input.minStarRating) return false;
    if (input.minReviewScore !== null && (record.reviewScore ?? -1) < input.minReviewScore) return false;
    if (input.minReviewCount !== null && (record.reviewCount ?? -1) < input.minReviewCount) return false;
    return true;
}
