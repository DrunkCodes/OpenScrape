import { parseBingMapsUrl } from './features/scrapeByUrl.js';
import {
    NEARBY_CATEGORY_QUERIES,
    type ActorInput,
    type NearbyCategory,
    type NormalizedInput,
    type NormalizedSearchTask,
    type SearchTaskInput,
} from './types.js';

const DEFAULT_ZOOM = 13;
const MAX_ITEMS_CAP = 10_000_000;

const ALL_NEARBY_CATEGORIES = Object.keys(NEARBY_CATEGORY_QUERIES) as NearbyCategory[];

function positiveInt(value: number | undefined | null, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function clean(value: string | undefined | null): string {
    return (value ?? '').trim();
}

function optionalNumber(value: number | undefined | null): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Radius in metres — clamped to a sane range; null when not requested. */
function optionalRadius(value: number | undefined | null): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
    return Math.min(Math.max(Math.floor(value), 50), 100_000);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value)
        ? value.filter((item) => item !== null && item !== undefined && String(item).trim() !== '')
        : [];
}

/** Keyword + location tasks from the Console's `searchTasks` list. */
function buildSearchTasks(rawInput: ActorInput, defaultPlacesPerQuery: number): NormalizedSearchTask[] {
    const tasks: NormalizedSearchTask[] = [];
    for (const raw of arr(rawInput.searchTasks as SearchTaskInput[])) {
        const query = clean(raw?.query);
        if (!query) continue;

        const location = clean(raw?.location);
        const latitude = optionalNumber(raw?.latitude);
        const longitude = optionalNumber(raw?.longitude);
        const radiusMeters = optionalRadius(raw?.radiusMeters);

        tasks.push({
            taskIndex: tasks.length,
            featureType: 'search',
            label: location ? `${query} | ${location}` : query,
            query,
            location,
            latitude,
            longitude,
            zoom: DEFAULT_ZOOM,
            placesPerQuery: positiveInt(raw?.placesPerQuery, defaultPlacesPerQuery),
            // Kept even without coordinates so validation can fail loudly rather
            // than silently running an un-bounded search.
            radiusMeters,
        });
    }
    return tasks;
}

/** One task per selected category around the nearby location. */
function buildNearbyTasks(rawInput: ActorInput, defaultPlacesPerQuery: number): NormalizedSearchTask[] {
    const location = clean(rawInput.nearbyLocation);
    const selected = arr(rawInput.nearbyCategories);
    const categories = selected.length ? (selected as NearbyCategory[]) : ALL_NEARBY_CATEGORIES;

    const tasks: NormalizedSearchTask[] = [];
    for (const category of categories) {
        const query = NEARBY_CATEGORY_QUERIES[category] ?? clean(category);
        if (!query) continue;

        tasks.push({
            taskIndex: 0,
            featureType: 'nearby',
            label: location ? `${query} | ${location}` : query,
            query,
            location,
            latitude: null,
            longitude: null,
            zoom: DEFAULT_ZOOM,
            placesPerQuery: positiveInt(rawInput.placesPerCategory, defaultPlacesPerQuery),
            radiusMeters: null,
        });
    }
    return tasks;
}

/**
 * Keep only links we can actually resolve, de-duplicated. Unticking the
 * Scrape by URL box ignores the list entirely; otherwise a non-empty list is
 * honoured without needing the box ticked.
 */
function buildScrapeUrls(rawInput: ActorInput): { urls: string[]; rejected: number } {
    if (rawInput.enableScrapeByUrl === false) return { urls: [], rejected: 0 };

    const supplied = arr(rawInput.scrapeUrls as string[]).map((value) => String(value).trim());
    const urls: string[] = [];
    for (const value of supplied) {
        if (!value) continue;
        if (parseBingMapsUrl(value) === null) continue;
        if (!urls.includes(value)) urls.push(value);
    }

    return { urls, rejected: supplied.length - urls.length };
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const placesPerQuery = positiveInt(rawInput.placesPerQuery, 20);

    const searchTasks =
        rawInput.enableSearch === false ? [] : buildSearchTasks(rawInput, placesPerQuery);
    const nearbyTasks =
        rawInput.enableNearby === true ? buildNearbyTasks(rawInput, placesPerQuery) : [];

    // Nearby tasks follow search tasks so task indexes stay stable and unique.
    const tasks = [...searchTasks, ...nearbyTasks].map((task, index) => ({
        ...task,
        taskIndex: index,
    }));

    const { urls: scrapeUrls, rejected: rejectedUrlCount } = buildScrapeUrls(rawInput);

    return {
        searchTasks: tasks,
        searchTaskCount: searchTasks.length,
        nearbyTaskCount: nearbyTasks.length,
        scrapeUrls,
        rejectedUrlCount,
        placesPerQuery,
        maxPagesPerQuery: positiveInt(rawInput.maxPagesPerQuery, 50),

        minRating:
            typeof rawInput.minRating === 'number'
                ? Math.min(Math.max(rawInput.minRating, 0), 5)
                : null,
        requirePhone: rawInput.requirePhone === true,
        requireWebsite: rawInput.requireWebsite === true,
        categoryFilter: clean(rawInput.categoryFilter).toLowerCase(),
        excludeClosed: rawInput.excludeClosed !== false,

        fetchPlaceDetails: rawInput.fetchPlaceDetails !== false,
        fetchEmails: rawInput.fetchEmails === true,

        language: clean(rawInput.language) || 'en',
        country: clean(rawInput.country).toLowerCase() || 'us',
        maxItems: Math.min(positiveInt(rawInput.maxItems, 10_000), MAX_ITEMS_CAP),
        maxConcurrency: Math.min(positiveInt(rawInput.maxConcurrency, 8), 32),
        requestDelayMs: Math.max(0, rawInput.requestDelayMs ?? 150),

        webhookUrl: clean(rawInput.webhookUrl),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
