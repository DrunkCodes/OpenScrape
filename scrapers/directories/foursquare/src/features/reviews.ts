import type { PlaceRecord } from '../types.js';
import type { FoursquareDataSource } from '../utils/foursquareClient.js';

/**
 * Add public reviews/tips to the SAME row, capped per place. Places without
 * public reviews are still exported untouched — this feature only ever adds.
 */
export async function enrichReviews(
    record: PlaceRecord,
    client: FoursquareDataSource,
    maxPerPlace: number,
): Promise<number> {
    try {
        const reviews = await client.fetchTips(record.placeId, maxPerPlace);
        if (!reviews.length) return 0;
        const capped = reviews.slice(0, maxPerPlace);
        record.reviews = capped;
        if (record.reviewCount === null || record.reviewCount === undefined) {
            record.reviewCount = capped.length;
        }
        return capped.length;
    } catch {
        return 0;
    }
}
