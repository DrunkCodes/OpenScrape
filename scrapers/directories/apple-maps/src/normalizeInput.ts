import type { ActorInput, NormalizedInput, NormalizedSearchTask } from './types.js';

export function normalizeInput(raw: ActorInput = {}): NormalizedInput {
    const enableSearch = raw.enableSearch !== false;
    const placesPerQuery = Math.max(1, Math.min(raw.placesPerQuery ?? 10, 5000));
    const maxPagesPerQuery = Math.max(1, Math.min(raw.maxPagesPerQuery ?? 10, 50));
    const maxConcurrency = Math.max(1, Math.min(raw.maxConcurrency ?? 4, 10));
    const maxItems = Math.max(1, raw.maxItems ?? 10000);

    const language = (raw.language || 'en-US').trim();
    const country = (raw.country || 'us').trim().toLowerCase();

    // 1. Search tasks
    const searchTasks: NormalizedSearchTask[] = [];
    if (enableSearch && Array.isArray(raw.searchTasks)) {
        let taskIndex = 0;
        for (const task of raw.searchTasks) {
            const query = (task.query || '').trim();
            if (!query) continue;
            const location = (task.location || '').trim();
            const label = location ? `${query} in ${location}` : query;
            const taskPlaces = Math.max(1, task.placesPerQuery ?? placesPerQuery);
            const latitude = typeof task.latitude === 'number' && !Number.isNaN(task.latitude) ? task.latitude : null;
            const longitude = typeof task.longitude === 'number' && !Number.isNaN(task.longitude) ? task.longitude : null;
            const radiusMeters = typeof task.radiusMeters === 'number' && task.radiusMeters > 0 ? task.radiusMeters : null;

            searchTasks.push({
                taskIndex,
                query,
                location,
                label,
                placesPerQuery: taskPlaces,
                latitude,
                longitude,
                radiusMeters,
                featureType: 'search',
            });
            taskIndex += 1;
        }
    }

    // Default demo if search is on and no tasks supplied
    if (enableSearch && searchTasks.length === 0 && !raw.enableNearby && !raw.enableScrapeByUrl) {
        searchTasks.push({
            taskIndex: 0,
            query: 'coffee shops',
            location: 'Austin, TX',
            label: 'coffee shops in Austin, TX',
            placesPerQuery: 10,
            latitude: null,
            longitude: null,
            radiusMeters: null,
            featureType: 'search',
        });
    }

    // 2. Nearby discovery
    const enableNearby = Boolean(raw.enableNearby);
    const nearbyLocation = (raw.nearbyLocation || '').trim();
    const nearbyCategories = Array.isArray(raw.nearbyCategories) && raw.nearbyCategories.length > 0
        ? raw.nearbyCategories
        : ['cafes', 'restaurants', 'hotels', 'gyms', 'dentists'];
    const placesPerCategory = Math.max(1, raw.placesPerCategory ?? 10);

    let nearbyTaskCount = 0;
    if (enableNearby && nearbyLocation) {
        let taskIndex = searchTasks.length;
        for (const cat of nearbyCategories) {
            const query = cat.replace(/_/g, ' ');
            searchTasks.push({
                taskIndex,
                query,
                location: nearbyLocation,
                label: `${query} near ${nearbyLocation}`,
                placesPerQuery: placesPerCategory,
                latitude: null,
                longitude: null,
                radiusMeters: null,
                featureType: 'nearby',
            });
            taskIndex += 1;
            nearbyTaskCount += 1;
        }
    }

    // 3. Scrape by URL
    const enableScrapeByUrl = Boolean(raw.enableScrapeByUrl) || (Array.isArray(raw.scrapeUrls) && raw.scrapeUrls.length > 0);
    const scrapeUrls: string[] = [];
    let rejectedUrlCount = 0;
    if (enableScrapeByUrl && Array.isArray(raw.scrapeUrls)) {
        for (const url of raw.scrapeUrls) {
            const trimmed = (url || '').trim();
            if (!trimmed) continue;
            if (trimmed.includes('maps.apple.com') || trimmed.includes('apple.com/maps')) {
                scrapeUrls.push(trimmed);
            } else {
                rejectedUrlCount += 1;
            }
        }
    }

    // Lead details toggle: if enableLeadDetails is set, turn on full place details and email discovery
    const enableLeadDetails = Boolean(raw.enableLeadDetails);
    const fetchPlaceDetails = raw.fetchPlaceDetails ?? (enableLeadDetails || true);
    const fetchEmails = raw.fetchEmails ?? enableLeadDetails;

    return {
        enableSearch,
        searchTasks,
        searchTaskCount: searchTasks.length - nearbyTaskCount,
        nearbyTaskCount,
        placesPerQuery,
        maxPagesPerQuery,

        enableNearby,
        nearbyCategories,
        nearbyLocation,
        placesPerCategory,

        enableScrapeByUrl,
        scrapeUrls,
        rejectedUrlCount,

        enableLeadDetails,
        fetchPlaceDetails,
        fetchEmails,

        language,
        country,
        maxItems,
        maxConcurrency,

        webhookUrl: (raw.webhookUrl || '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
        proxyConfiguration: raw.proxyConfiguration,
    };
}
