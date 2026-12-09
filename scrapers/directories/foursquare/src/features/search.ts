import type { NormalizedInput, NormalizedSearchTask, PlaceRecord } from '../types.js';
import type { FoursquareDataSource } from '../utils/foursquareClient.js';
import { mapPlace } from '../utils/mapping.js';

/**
 * One keyword + location search task. The search row carries every published
 * contact field the source returns for the card; full profiles are added later,
 * in place, by the enrichment step.
 */
export async function executeSearchTask(
    task: NormalizedSearchTask,
    client: FoursquareDataSource,
    input: NormalizedInput,
): Promise<PlaceRecord[]> {
    const places = await client.searchPlaces({
        query: task.query,
        location: task.location || undefined,
        latitude: task.latitude,
        longitude: task.longitude,
        radiusMeters: task.radiusMeters,
        limit: task.placesPerQuery,
        sort: input.searchSort,
        openNow: input.searchOpenNow,
        includePremium: false,
    });

    return places.map((place) =>
        mapPlace(place, {
            featureType: task.featureType,
            searchQuery: task.query,
            searchLocation: task.location || null,
            includePremium: false,
        }),
    );
}
