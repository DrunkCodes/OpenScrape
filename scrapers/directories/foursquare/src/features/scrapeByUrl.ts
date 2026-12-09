import type { PlaceRecord } from '../types.js';
import type { FoursquareDataSource } from '../utils/foursquareClient.js';
import { mapPlace } from '../utils/mapping.js';

/**
 * Resolve one place link (or bare place ID) into a full structured row. The
 * row is already a full profile, so no second pass is needed for it.
 */
export async function resolveScrapeTarget(
    placeId: string,
    client: FoursquareDataSource,
): Promise<PlaceRecord | null> {
    const place = await client.fetchPlaceDetails(placeId, { includePremium: true });
    if (!place) return null;

    const record = mapPlace(place, { featureType: 'scrape_by_url', includePremium: true });
    record.featureType = 'scrape_by_url';
    record.detailsFetched = true;
    record.premiumFieldsAvailable = client.premiumFieldsStatus();
    return record;
}
