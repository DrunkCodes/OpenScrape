/** Map Apify Console input to normalized internal input with defaults applied. */
import { CATEGORY_LABEL, DEFAULTS, GEO_BY_LOCATION, normalizeGeoId } from './config/constants.js';
import type { ActorInput, Category, NormalizedInput, NormalizedListingTask } from './types.js';

const MAX_ITEMS_CAP = 1_000_000;

function uniqueStrings(values: string[] | undefined): string[] {
    if (!Array.isArray(values)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of values) {
        const trimmed = String(value ?? '').trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        out.push(trimmed);
    }
    return out;
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function asCategory(value: unknown): Category {
    const raw = String(value ?? 'restaurant').toLowerCase();
    if (raw === 'hotel' || raw === 'hotels') return 'hotel';
    if (raw === 'attraction' || raw === 'attractions') return 'attraction';
    return 'restaurant';
}

function normalizeTask(raw: { category?: string; location?: string; maxItems?: number }, index: number): NormalizedListingTask | null {
    const location = (raw.location ?? '').trim();
    if (!location) return null;
    const category = asCategory(raw.category);
    const maxItems = positiveInt(raw.maxItems, 0);

    if (/^https?:\/\//i.test(location)) {
        if (!/tripadvisor\./i.test(location)) return null;
        return {
            taskIndex: index,
            label: `${CATEGORY_LABEL[category]} | custom URL`,
            category,
            location,
            geoId: null,
            listingUrl: location,
            maxItems,
        };
    }

    const geoId = normalizeGeoId(location) ?? GEO_BY_LOCATION[location.toLowerCase()] ?? null;
    return {
        taskIndex: index,
        label: `${CATEGORY_LABEL[category]} | ${location}`,
        category,
        location,
        geoId,
        listingUrl: null,
        maxItems,
    };
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const taskCandidates = Array.isArray(input.listingTasks) ? input.listingTasks : [];
    const listingTasks = taskCandidates
        .map((task, index) => normalizeTask(task ?? {}, index))
        .filter((task): task is NormalizedListingTask => task !== null)
        .map((task, index) => ({ ...task, taskIndex: index }));

    return {
        enableListingDiscovery: input.enableListingDiscovery !== false,
        listingTasks,
        maxPagesPerTask: positiveInt(input.maxPagesPerTask, DEFAULTS.maxPagesPerTask),
        enrichListings: input.enrichListings !== false,

        enablePlaceDetails: input.enablePlaceDetails === true,
        placeUrls: uniqueStrings(input.placeUrls),

        enableReviews: input.enableReviews === true,
        reviewUrls: uniqueStrings(input.reviewUrls),
        maxReviewsPerPlace: positiveInt(input.maxReviewsPerPlace, DEFAULTS.maxReviewsPerPlace),

        maxItems: Math.min(positiveInt(input.maxItems, DEFAULTS.maxItems), MAX_ITEMS_CAP),
        maxPerTask: 0,
        webhookUrl: (input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
