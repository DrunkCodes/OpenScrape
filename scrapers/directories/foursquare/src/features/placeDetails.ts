import type { PlaceRecord } from '../types.js';
import type { FoursquareDataSource } from '../utils/foursquareClient.js';
import { mapPlace, refreshTags } from '../utils/mapping.js';

/**
 * Enrich a discovered place IN PLACE — the same row gains opening hours,
 * price level, rating, review count, photos and any contact fields the card did
 * not carry. The row is never duplicated, filtered or replaced.
 */
export async function enrichPlaceProfile(
    record: PlaceRecord,
    client: FoursquareDataSource,
): Promise<{ ok: boolean; premiumFieldsAvailable: boolean | null }> {
    let place;
    try {
        place = await client.fetchPlaceDetails(record.placeId, { includePremium: true });
    } catch {
        return { ok: false, premiumFieldsAvailable: client.premiumFieldsStatus() };
    }
    if (!place) return { ok: false, premiumFieldsAvailable: client.premiumFieldsStatus() };

    const full = mapPlace(place, {
        featureType: record.featureType,
        searchQuery: record.searchQuery ?? null,
        searchLocation: record.searchLocation ?? null,
        includePremium: true,
    });

    // Merge: only fill gaps or refresh with the fuller published value.
    record.name = full.name || record.name;
    record.category = full.category || record.category;
    record.categories = full.categories ?? record.categories;
    record.address = full.address ?? record.address;
    record.street = full.street ?? record.street;
    record.city = full.city ?? record.city;
    record.state = full.state ?? record.state;
    record.postalCode = full.postalCode ?? record.postalCode;
    record.country = full.country ?? record.country;
    record.phone = full.phone ?? record.phone;
    record.website = full.website ?? record.website;
    if (full.email) {
        record.email = full.email;
        record.emails = Array.from(new Set([...(record.emails ?? []), full.email]));
    }
    if (full.socials?.length) {
        record.socials = Array.from(new Set([...(record.socials ?? []), ...full.socials]));
        record.socialProfiles = { ...(record.socialProfiles ?? {}), ...(full.socialProfiles ?? {}) };
    }
    record.latitude = full.latitude ?? record.latitude;
    record.longitude = full.longitude ?? record.longitude;
    record.rating = full.rating ?? record.rating;
    record.ratingFormatted = full.ratingFormatted ?? record.ratingFormatted;
    record.reviewCount = full.reviewCount ?? record.reviewCount;
    record.price = full.price ?? record.price;
    record.description = full.description ?? record.description;
    record.hours = full.hours ?? record.hours;
    record.photos = full.photos ?? record.photos;
    record.timezone = full.timezone ?? record.timezone;
    record.foursquareUrl = full.foursquareUrl ?? record.foursquareUrl;
    record.distanceMeters = record.distanceMeters ?? full.distanceMeters;

    record.detailsFetched = true;
    record.premiumFieldsAvailable = client.premiumFieldsStatus();
    refreshTags(record);

    return { ok: true, premiumFieldsAvailable: record.premiumFieldsAvailable ?? null };
}
