import type { AppleMapsClient } from '../utils/appleMapsClient.js';
import type { NormalizedSearchTask, PlaceRecord } from '../types.js';

export async function executeSearchTask(
    task: NormalizedSearchTask,
    client: AppleMapsClient,
    language: string,
): Promise<PlaceRecord[]> {
    const query = task.location ? `${task.query} in ${task.location}` : task.query;

    let lat = task.latitude;
    let lng = task.longitude;

    if (lat === null && lng === null && task.location) {
        const geo = await client.geocodeLocation(task.location);
        if (geo) {
            lat = geo.latitude;
            lng = geo.longitude;
        }
    }

    const places = await client.searchPlaces({
        query,
        latitude: lat,
        longitude: lng,
        language,
    });

    return places.map((p) => {
        const hasPhone = Boolean(p.phone && p.phone.trim() !== '');
        const hasWebsite = Boolean(p.website && p.website.trim() !== '');
        const hasEmail = Boolean(Array.isArray(p.emails) && p.emails.length > 0);
        const hasHours = Boolean(Array.isArray(p.hours) && p.hours.length > 0);

        return {
            ...p,
            hasPhone,
            hasWebsite,
            hasEmail,
            hasHours,
            detailsFetched: false,
            leadDetailsEnriched: hasPhone || hasWebsite || hasEmail,
            featureType: task.featureType,
            searchQuery: task.query,
            searchLocation: task.location || undefined,
        };
    });
}
