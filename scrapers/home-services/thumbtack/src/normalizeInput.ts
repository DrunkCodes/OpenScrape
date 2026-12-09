/** Input normalization — defaults, clamps, and list coercion. */
import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';

/** Kept in sync with the input schema defaults. */
const DEFAULT_MAX_RESULTS_PER_TASK = 10;
const DEFAULT_MAX_ITEMS = 10;
const DEFAULT_MAX_RELATED_CATEGORIES = 4;
const DEFAULT_MAX_REVIEWS_PER_PRO = 10;
const MAX_ITEMS_CAP = 1_000_000;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function toInt(value: unknown, fallback: number): number {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
}

export function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value
            .map((entry) => String(entry ?? '').trim())
            .filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n;]/)
            .map((entry) => entry.trim())
            .filter(Boolean);
    }
    return [];
}

/** Keep "Austin, TX" as one location — never split on the comma. */
export function asLocations(value: unknown): string[] {
    if (Array.isArray(value)) return value.map((entry) => String(entry ?? '').trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
        if (/[;\n]/.test(value)) {
            return value
                .split(/[;\n]/)
                .map((entry) => entry.trim())
                .filter(Boolean);
        }
        return [value.trim()];
    }
    return [];
}

function buildSearchTasks(input: ActorInput, perTaskDefault: number): NormalizedSearchTask[] {
    const rawTasks = Array.isArray(input.searchTasks) ? input.searchTasks : [];
    const tasks: NormalizedSearchTask[] = [];

    for (const raw of rawTasks) {
        const category = String((raw as SearchTaskInput)?.category ?? '').trim();
        if (!category) continue;
        const location = String((raw as SearchTaskInput)?.location ?? '').trim();
        const maxResults = (raw as SearchTaskInput)?.maxResults;
        tasks.push({
            taskIndex: tasks.length,
            label: `${category} | ${location || 'all areas'}`,
            category,
            location,
            maxResults: clamp(toInt(maxResults, perTaskDefault), 1, 10_000),
        });
    }

    return tasks;
}

export function normalizeInput(raw: ActorInput): NormalizedInput {
    const maxResultsPerTask = clamp(
        toInt(raw.maxResultsPerTask, DEFAULT_MAX_RESULTS_PER_TASK) || DEFAULT_MAX_RESULTS_PER_TASK,
        1,
        10_000,
    );

    return {
        enableProSearch: raw.enableProSearch !== false,
        searchTasks: buildSearchTasks(raw, maxResultsPerTask),
        maxResultsPerTask,
        maxRelatedCategoriesPerTask: clamp(
            toInt(raw.maxRelatedCategoriesPerTask, DEFAULT_MAX_RELATED_CATEGORIES),
            0,
            15,
        ),

        enableLeadDetails: raw.enableLeadDetails !== false,

        enableProDetails: raw.enableProDetails === true,
        proUrls: asList(raw.proUrls),

        enableReviews: raw.enableReviews === true,
        reviewUrls: asList(raw.reviewUrls),
        maxReviewsPerPro: clamp(
            toInt(raw.maxReviewsPerPro, DEFAULT_MAX_REVIEWS_PER_PRO) || DEFAULT_MAX_REVIEWS_PER_PRO,
            1,
            50,
        ),

        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        scrapeUrls: asList(raw.scrapeUrls),

        maxItems: clamp(toInt(raw.maxItems, DEFAULT_MAX_ITEMS) || DEFAULT_MAX_ITEMS, 1, MAX_ITEMS_CAP),

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
