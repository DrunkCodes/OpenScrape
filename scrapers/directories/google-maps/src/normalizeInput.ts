import type {
    ActorInput,
    NearbyCategory,
    NormalizedInput,
    NormalizedSearchTask,
    SearchTaskInput,
} from './types.js';

const DEFAULT_ZOOM = 13.1;
const MAX_ITEMS_CAP = 10_000_000;

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined && String(item).trim() !== '') : [];
}

function normalizeSearchTask(raw: SearchTaskInput, index: number, defaultPlacesPerQuery: number): NormalizedSearchTask | null {
    const query = (raw.query ?? '').trim();
    if (!query) return null;

    const location = (raw.location ?? '').trim();
    return {
        taskIndex: index,
        label: location ? `${query} | ${location}` : query,
        query,
        location,
        latitude: null,
        longitude: null,
        zoom: DEFAULT_ZOOM,
        placesPerQuery: positiveInt(raw.placesPerQuery, defaultPlacesPerQuery),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultPlacesPerQuery: number): NormalizedSearchTask[] {
    const tasks = Array.isArray(rawInput.searchTasks)
        ? rawInput.searchTasks
              .map((task, index) => normalizeSearchTask(task, index, defaultPlacesPerQuery))
              .filter((task): task is NormalizedSearchTask => task !== null)
        : [];

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

const ALL_NEARBY: NearbyCategory[] = [
    'restaurants',
    'hotels',
    'cafes',
    'bars',
    'gyms',
    'dentists',
    'doctors',
    'pharmacies',
    'gas_stations',
    'parking',
    'shopping',
    'beauty_salons',
    'auto_repair',
    'lawyers',
    'real_estate',
    'schools',
    'banks',
    'hospitals',
];

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const leadMode = rawInput.enableLeadFilters === true;
    const placesPerQuery = positiveInt(rawInput.placesPerQuery, 20);
    const searchTasks = buildSearchTasks(rawInput, placesPerQuery);

    return {
        ...rawInput,
        enableSearch: rawInput.enableSearch !== false,
        searchTasks,
        placesPerQuery,
        maxPagesPerQuery: positiveInt(rawInput.maxPagesPerQuery, 50),
        minRating: typeof rawInput.minRating === 'number' ? Math.min(Math.max(rawInput.minRating, 0), 5) : null,
        priceLevels: arr(rawInput.priceLevels).length ? arr(rawInput.priceLevels) : [],
        openNow: rawInput.openNow === true,
        excludeClosed: rawInput.excludeClosed !== false,
        requirePhone: rawInput.requirePhone === true,
        requireWebsite: rawInput.requireWebsite === true,
        categoryFilter: (rawInput.categoryFilter ?? '').trim(),
        fetchExtendedDetails: false,
        hadExtendedDetailsRequested: rawInput.fetchExtendedDetails === true,
        fetchReviewsOnSearch: false,
        searchMaxReviewsPerPlace: positiveInt(rawInput.searchMaxReviewsPerPlace, 20),
        fetchEmails: rawInput.fetchEmails === true,
        hadSearchReviewsRequested: rawInput.fetchReviewsOnSearch === true,

        enableNearby: rawInput.enableNearby === true,
        nearbyCategories: arr(rawInput.nearbyCategories).length
            ? (arr(rawInput.nearbyCategories) as NearbyCategory[])
            : ALL_NEARBY,
        nearbyLocation: (rawInput.nearbyLocation ?? '').trim(),
        nearbyRadiusMeters: Math.min(Math.max(rawInput.nearbyRadiusMeters ?? 5000, 100), 100_000),
        placesPerCategory: positiveInt(rawInput.placesPerCategory ?? rawInput.placesPerQuery, placesPerQuery),

        enablePlaceDetails: rawInput.enablePlaceDetails === true,
        placeUrls: arr(rawInput.placeUrls),
        fetchReviewsOnDetails: false,
        maxReviewsPerPlace: positiveInt(rawInput.maxReviewsPerPlace, 20),
        includeImages: rawInput.includeImages !== false,

        enableReviews: false,
        reviewPlaceUrls: arr(rawInput.reviewPlaceUrls),
        reviewsPerPlace: positiveInt(rawInput.reviewsPerPlace, 50),
        minReviewRating: typeof rawInput.minReviewRating === 'number' ? Math.min(Math.max(rawInput.minReviewRating, 1), 5) : null,
        includeReviewImages: rawInput.includeReviewImages !== false,
        includeOwnerResponses: rawInput.includeOwnerResponses !== false,

        leadMode,
        leadRequirePhone: leadMode && rawInput.leadRequirePhone !== false,
        leadRequireWebsite: leadMode && rawInput.leadRequireWebsite === true,
        leadMinRating: leadMode && typeof rawInput.leadMinRating === 'number' ? Math.min(Math.max(rawInput.leadMinRating, 0), 5) : null,

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: arr(rawInput.scrapeUrls),

        language: (rawInput.language ?? 'en').trim() || 'en',
        country: (rawInput.country ?? 'us').trim().toLowerCase() || 'us',
        maxItems: Math.min(positiveInt(rawInput.maxItems, 10_000), MAX_ITEMS_CAP),
        includeRaw: rawInput.includeRaw === true,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}