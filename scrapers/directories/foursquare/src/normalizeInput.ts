import type {
    ActorInput,
    NormalizedInput,
    NormalizedSearchTask,
    SearchSort,
} from './types.js';
import { UserFacingError } from './utils/safeLog.js';

const DEFAULT_PLACES_PER_TASK = 10;
const MAX_PLACES_PER_TASK = 50;
const DEFAULT_NEARBY_RADIUS_METERS = 2000;

const DEFAULT_NEARBY_CATEGORIES = ['cafes', 'restaurants', 'hotels', 'gyms', 'dentists'];

/**
 * A place link, a venue path, or a bare place ID. The ID is the stable
 * identifier Foursquare publishes for the place.
 */
export function extractPlaceIdentifier(value: string): string | null {
    const trimmed = (value ?? '').trim();
    if (!trimmed) return null;

    if (/^[0-9a-f]{24}$/i.test(trimmed)) return trimmed;

    const fromUrl = trimmed.match(/foursquare\.com\/(?:v|venue)\/(?:[^/?#]+\/)?([0-9a-f]{24})/i)
        ?? trimmed.match(/foursquare\.com\/[^?#]*\/([0-9a-f]{24})/i);
    if (fromUrl) return fromUrl[1];

    return null;
}

function normalizeSort(value: string | undefined): SearchSort {
    const raw = (value ?? '').trim().toLowerCase();
    if (raw === 'distance' || raw === 'rating') return raw;
    return 'relevance';
}

/** Append the country context to a bare location so "Manchester" means Manchester, GB. */
function withCountryContext(location: string, country: string): string {
    const trimmed = location.trim();
    if (!trimmed || !country) return trimmed;
    if (/,\s*[a-z]{2}$/i.test(trimmed)) return trimmed;
    return `${trimmed}, ${country.toUpperCase()}`;
}

export function normalizeInput(raw: ActorInput = {}): NormalizedInput {
    const enableSearch = raw.enableSearch !== false;
    const placesPerQuery = clampPlaces(raw.placesPerQuery ?? DEFAULT_PLACES_PER_TASK);
    const searchSort = normalizeSort(raw.searchSort);
    const searchOpenNow = Boolean(raw.searchOpenNow);
    const maxItems = Math.max(1, Math.floor(raw.maxItems ?? 10000));
    const country = (raw.country || 'us').trim().toLowerCase();

    // ── 1. Keyword + location search ──
    const searchTasks: NormalizedSearchTask[] = [];
    if (enableSearch && Array.isArray(raw.searchTasks)) {
        let taskIndex = 0;
        for (const task of raw.searchTasks) {
            const query = (task?.query ?? '').trim();
            const location = (task?.location ?? '').trim();
            if (!query && !location) continue;

            const latitude = toNumber(task?.latitude);
            const longitude = toNumber(task?.longitude);
            const hasCoordinates = latitude !== null && longitude !== null;
            const radiusMeters = toNumber(task?.radiusMeters);

            const label = query
                ? location
                    ? `${query} in ${location}`
                    : hasCoordinates
                      ? `${query} near your coordinates`
                      : query
                : location;

            searchTasks.push({
                taskIndex,
                query,
                location: location ? withCountryContext(location, country) : '',
                label,
                placesPerQuery: clampPlaces(task?.placesPerQuery ?? placesPerQuery),
                latitude,
                longitude,
                radiusMeters: radiusMeters !== null && radiusMeters > 0 ? radiusMeters : null,
                featureType: 'search',
            });
            taskIndex += 1;
        }
    }

    // ── 2. Nearby category discovery ──
    const enableNearby = Boolean(raw.enableNearby);
    const nearbyLocation = (raw.nearbyLocation ?? '').trim();
    const nearbyCategories =
        Array.isArray(raw.nearbyCategories) && raw.nearbyCategories.length
            ? raw.nearbyCategories.map((c) => String(c).replace(/_/g, ' ').trim()).filter(Boolean)
            : DEFAULT_NEARBY_CATEGORIES;
    const placesPerCategory = clampPlaces(raw.placesPerCategory ?? DEFAULT_PLACES_PER_TASK);
    const nearbyRadiusMeters = toNumber(raw.nearbyRadiusMeters) ?? DEFAULT_NEARBY_RADIUS_METERS;

    let nearbyTaskCount = 0;
    if (enableNearby && nearbyLocation) {
        let taskIndex = searchTasks.length;
        for (const category of nearbyCategories) {
            searchTasks.push({
                taskIndex,
                query: category,
                location: withCountryContext(nearbyLocation, country),
                label: `${category} near ${nearbyLocation}`,
                placesPerQuery: placesPerCategory,
                latitude: null,
                longitude: null,
                radiusMeters: nearbyRadiusMeters,
                featureType: 'nearby',
            });
            taskIndex += 1;
            nearbyTaskCount += 1;
        }
    }

    // Default demo: a useful first run with no configuration at all.
    const enableScrapeByUrl = Boolean(raw.enableScrapeByUrl) || (Array.isArray(raw.scrapeUrls) && raw.scrapeUrls.length > 0);
    const scrapeUrls: string[] = [];
    let rejectedUrlCount = 0;
    if (enableScrapeByUrl && Array.isArray(raw.scrapeUrls)) {
        for (const entry of raw.scrapeUrls) {
            const identifier = extractPlaceIdentifier(String(entry ?? ''));
            if (identifier) scrapeUrls.push(identifier);
            else if (String(entry ?? '').trim()) rejectedUrlCount += 1;
        }
    }

    if (enableSearch && searchTasks.length === 0 && !enableNearby && scrapeUrls.length === 0) {
        searchTasks.push({
            taskIndex: 0,
            query: 'coffee shops',
            location: withCountryContext('Austin, TX', country),
            label: 'coffee shops in Austin, TX',
            placesPerQuery,
            latitude: null,
            longitude: null,
            radiusMeters: null,
            featureType: 'search',
        });
    }

    return {
        enableSearch,
        searchTasks,
        searchTaskCount: searchTasks.length - nearbyTaskCount,
        nearbyTaskCount,
        placesPerQuery,
        searchSort,
        searchOpenNow,

        enableNearby,
        nearbyCategories,
        nearbyLocation,
        placesPerCategory,
        nearbyRadiusMeters,

        fetchPlaceDetails: raw.fetchPlaceDetails !== false,
        enableReviews: Boolean(raw.enableReviews),
        reviewsMaxPerPlace: Math.max(1, Math.min(Math.floor(raw.reviewsMaxPerPlace ?? 10), 50)),
        enableLeadDetails: Boolean(raw.enableLeadDetails),

        enableScrapeByUrl,
        scrapeUrls,
        rejectedUrlCount,

        country,
        maxItems,

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
        proxyConfiguration: raw.proxyConfiguration,
    };
}

function toNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
    return null;
}

function clampPlaces(value: number): number {
    const parsed = Math.floor(Number(value));
    if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_PLACES_PER_TASK;
    return Math.min(parsed, MAX_PLACES_PER_TASK);
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.searchTaskCount > 0) features.push('place_search');
    if (input.nearbyTaskCount > 0) features.push('nearby_discovery');
    if (input.scrapeUrls.length > 0) features.push('scrape_by_url');
    if (input.fetchPlaceDetails) features.push('place_profiles');
    if (input.enableReviews) features.push('reviews');
    if (input.enableLeadDetails) features.push('contact_details');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * Feature-level validation. Every enabled feature with empty required fields
 * throws one clear sentence naming exactly what is missing.
 */
export function validateInput(input: NormalizedInput): void {
    const hasScrapeTargets = input.scrapeUrls.length > 0;
    const hasSearchTargets = input.searchTasks.length > 0;

    if (!hasSearchTargets && !hasScrapeTargets) {
        if (input.rejectedUrlCount > 0) {
            throw new UserFacingError(
                'None of the supplied links is a usable Foursquare place link or place ID. Paste links such as https://foursquare.com/v/central-park/40f9cfd0f964a5202d6c1fe3, or the place ID on its own.',
            );
        }
        if (input.enableNearby && !input.nearbyLocation) {
            throw new UserFacingError(
                'Nearby discovery is enabled but no location was provided. Add the city or area to sweep, e.g. "Austin, TX".',
            );
        }
        if (input.enableScrapeByUrl && hasScrapeTargets === false) {
            throw new UserFacingError(
                'Scrape places by URL is enabled but no place links were provided. Add at least one Foursquare place link or place ID.',
            );
        }
        throw new UserFacingError(
            'Nothing to collect. Add at least one keyword + location search row, enable Nearby discovery with a location, or paste Foursquare place links.',
        );
    }

    for (const task of input.searchTasks) {
        if (!task.query) {
            throw new UserFacingError(
                `Search row "${task.label}" is missing a keyword. Add what to look for, e.g. "coffee shops".`,
            );
        }
        const hasCoordinates = task.latitude !== null && task.longitude !== null;
        if (!task.location && !hasCoordinates) {
            throw new UserFacingError(
                `Search row "${task.label}" is missing a location. Add a city or area (e.g. "Austin, TX"), or set both centre coordinates.`,
            );
        }
        if (task.radiusMeters !== null && !hasCoordinates) {
            throw new UserFacingError(
                `Search row "${task.label}" sets a radius but is missing centre coordinates. Provide latitude and longitude, or remove the radius.`,
            );
        }
    }

    if (input.enableNearby && !input.nearbyLocation && input.nearbyTaskCount === 0 && !input.enableSearch) {
        throw new UserFacingError(
            'Nearby discovery is enabled but no location was provided. Add the city or area to sweep, e.g. "Austin, TX".',
        );
    }

    if (input.enableScrapeByUrl && !hasScrapeTargets) {
        if (input.rejectedUrlCount > 0) {
            throw new UserFacingError(
                'None of the supplied links is a usable Foursquare place link or place ID. Paste links such as https://foursquare.com/v/central-park/40f9cfd0f964a5202d6c1fe3.',
            );
        }
        throw new UserFacingError(
            'Scrape places by URL is enabled but no place links were provided. Add at least one Foursquare place link or place ID.',
        );
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new UserFacingError('webhookUrl must be a valid http or https URL.');
    }
}
