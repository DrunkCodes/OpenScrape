import type { AppleMapsClient } from '../utils/appleMapsClient.js';
import type { PlaceRecord } from '../types.js';

export async function enrichPlaceDetails(
    place: PlaceRecord,
    client: AppleMapsClient,
): Promise<PlaceRecord> {
    if (place.hours && place.hours.length > 0 && place.address) {
        return place;
    }

    if (place.appleMapsUrl) {
        try {
            const enriched = await client.resolvePlaceUrl(place.appleMapsUrl);
            if (enriched) {
                return {
                    ...place,
                    hours: enriched.hours || place.hours,
                    amenities: enriched.amenities || place.amenities,
                    about: enriched.about || place.about,
                    reviews: enriched.reviews || place.reviews,
                    rating: enriched.rating ?? place.rating,
                    reviewCount: enriched.reviewCount ?? place.reviewCount,
                    priceDescription: enriched.priceDescription || place.priceDescription,
                };
            }
        } catch {
            /* ignore enrichment failure */
        }
    }

    return place;
}
