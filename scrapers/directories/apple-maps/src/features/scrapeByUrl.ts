import type { AppleMapsClient } from '../utils/appleMapsClient.js';
import type { PlaceRecord } from '../types.js';

export async function resolveScrapeUrl(
    url: string,
    client: AppleMapsClient,
): Promise<PlaceRecord | null> {
    const place = await client.resolvePlaceUrl(url);
    if (!place) return null;

    const hasPhone = Boolean(place.phone && place.phone.trim() !== '');
    const hasWebsite = Boolean(place.website && place.website.trim() !== '');
    const hasEmail = Boolean(Array.isArray(place.emails) && place.emails.length > 0);
    const hasHours = Boolean(Array.isArray(place.hours) && place.hours.length > 0);

    return {
        ...place,
        hasPhone,
        hasWebsite,
        hasEmail,
        hasHours,
        detailsFetched: true,
        leadDetailsEnriched: hasPhone || hasWebsite || hasEmail,
        featureType: 'scrape_by_url',
        appleMapsUrl: place.appleMapsUrl || url,
    };
}
