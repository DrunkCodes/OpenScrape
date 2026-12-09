import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';
import { parseLocation } from './utils/slugs.js';

const MAX_ITEMS_CAP = 1_000_000;

export const DEFAULT_MAX_ITEMS = 10_000;
export const DEMO_CATEGORY = 'roofing';
export const DEMO_LOCATION = 'Austin, TX';
/** Demo defaults: a first run with no input at all still returns real businesses. */
export const DEMO_TASKS: SearchTaskInput[] = [
    { category: DEMO_CATEGORY, location: DEMO_LOCATION, maxResults: 10 },
];

function positiveInt(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function optionalPositiveInt(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return fallback;
    return Math.floor(value);
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n]/)
            .map((entry) => entry.trim())
            .filter(Boolean);
    }
    return [];
}

/**
 * Build one search task per trade + city row. The city must include its state
 * because that is how the directory addresses a market; a row without a
 * readable city is dropped and reported by validation when nothing is left.
 */
function normalizeSearchTask(
    raw: SearchTaskInput,
    index: number,
    defaultMaxResults: number,
): NormalizedSearchTask | null {
    const category = String(raw.category ?? '').trim();
    const location = String(raw.location ?? '').trim();
    if (!location) return null;

    const parsed = parseLocation(location);
    if (!parsed) return null;

    return {
        taskIndex: index,
        label: `${category || 'pros'} | ${parsed.display}`,
        category: category || 'contractor',
        categorySlug: '',
        categoryLabel: category || 'contractor',
        location,
        citySlug: parsed.citySlug,
        stateAbbr: parsed.stateAbbr,
        locationDisplay: parsed.display,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    const provided = Array.isArray(rawInput.searchTasks) ? rawInput.searchTasks : null;

    // No list at all (fresh run, API caller) → demo task, so Start always works.
    if (provided === null) {
        return DEMO_TASKS.map((task, index) => normalizeSearchTask(task, index, defaultMaxResults)).filter(
            (task): task is NormalizedSearchTask => task !== null,
        );
    }

    // A provided list is authoritative: unusable rows are dropped, and when
    // nothing usable remains validation raises a clear feature-level error.
    return provided
        .map((task, index) => normalizeSearchTask(task ?? {}, index, defaultMaxResults))
        .filter((task): task is NormalizedSearchTask => task !== null)
        .map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const maxResultsPerTask = positiveInt(rawInput.maxResultsPerTask, 10);

    return {
        ...rawInput,
        enableProSearch: rawInput.enableProSearch !== false,
        searchTasks: buildSearchTasks(rawInput, maxResultsPerTask),
        maxResultsPerTask,
        maxPagesPerTask: optionalPositiveInt(rawInput.maxPagesPerTask, 5),
        enableProfileDetails: rawInput.enableProfileDetails === true,
        enableReviews: rawInput.enableReviews === true,
        maxReviewsPerBusiness: Math.min(Math.max(positiveInt(rawInput.maxReviewsPerBusiness ?? 10, 10), 1), 200),
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        maxItems: Math.min(positiveInt(rawInput.maxItems, DEFAULT_MAX_ITEMS), MAX_ITEMS_CAP),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(
                Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 250,
                5000,
            ),
        ),
        // Each business can cost several lookups (its profile + its own site),
        // so the default fan-out is higher than a single-request actor's.
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 6), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
