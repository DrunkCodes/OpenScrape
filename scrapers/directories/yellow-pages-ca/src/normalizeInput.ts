import type {
    ActorInput,
    NormalizedInput,
    NormalizedSearchTask,
    SearchSort,
    SearchTaskInput,
} from './types.js';
import { normalizeWhat, normalizeWhere } from './utils/slugs.js';

const MAX_ITEMS_CAP = 1_000_000;

export const DEFAULT_MAX_ITEMS = 10_000;
export const DEMO_WHAT = 'plumber';
export const DEMO_WHERE = 'Toronto, ON';

const SORTS: SearchSort[] = ['relevance', 'rating', 'reviews', 'rating_reviews', 'name', 'distance'];

function positiveInt(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function optionalPositiveInt(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return null;
    return Math.floor(value);
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map((entry) => String(entry).trim()).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n]/)
            .map((entry) => entry.trim())
            .filter(Boolean);
    }
    return [];
}

/** Keep "Toronto, ON" as one location — never split on the space. */
function asLocations(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map((entry) => normalizeWhere(String(entry))).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        const parts = /[;\n]/.test(value) ? value.split(/[;\n]/) : [value];
        return parts.map((entry) => normalizeWhere(entry)).filter(Boolean);
    }
    return [];
}

function normalizeSearchTask(
    raw: SearchTaskInput,
    index: number,
    defaultMaxResults: number,
): NormalizedSearchTask | null {
    const what = normalizeWhat(raw.what ?? '') || DEMO_WHAT;
    const where = normalizeWhere(raw.where ?? '');
    if (!where) return null;
    return {
        taskIndex: index,
        label: `${what} | ${where}`,
        what,
        where,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length) {
        tasks = rawInput.searchTasks
            .map((task, index) => normalizeSearchTask(task, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    if (!tasks.length) {
        // Flat keys stay supported for API users, and an empty run still
        // produces a useful demo without any input at all.
        const flat = rawInput as Record<string, unknown>;
        const whats = asList(flat.what ?? flat.searchWhat ?? flat.searchActivity);
        const wheres = asLocations(flat.where ?? flat.searchWhere ?? flat.searchLocation);
        const whatTerms = whats.length ? whats.map(normalizeWhat) : [DEMO_WHAT];
        const whereTerms = wheres.length ? wheres : [DEMO_WHERE];
        for (const what of whatTerms) {
            for (const where of whereTerms) {
                tasks.push({
                    taskIndex: tasks.length,
                    what,
                    where,
                    label: `${what} | ${where}`,
                    maxResults: defaultMaxResults,
                });
            }
        }
    }

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const maxResultsPerTask = positiveInt(rawInput.maxResultsPerTask, 10);
    const rawScrapeUrls = asList(rawInput.scrapeUrls);
    const rawListingUrls = asList(rawInput.listingUrls);

    return {
        ...rawInput,
        enableSearch: rawInput.enableSearch !== false,
        searchTasks: buildSearchTasks(rawInput, maxResultsPerTask),
        maxResultsPerTask,
        maxPagesPerTask: optionalPositiveInt(rawInput.maxPagesPerTask),
        searchSort: SORTS.includes(rawInput.searchSort as SearchSort)
            ? (rawInput.searchSort as SearchSort)
            : 'relevance',
        enableListingDetails: rawInput.enableListingDetails === true,
        listingIds: asList(rawInput.listingIds).map((id) => id.replace(/[^\d]/g, '')).filter(Boolean),
        listingUrls: rawListingUrls,
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: rawScrapeUrls,
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        enableReviews: rawInput.enableReviews === true,
        maxReviewsPerBusiness: Math.min(Math.max(positiveInt(rawInput.maxReviewsPerBusiness ?? 10, 10), 1), 50),
        maxItems: Math.min(positiveInt(rawInput.maxItems, DEFAULT_MAX_ITEMS), MAX_ITEMS_CAP),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(
                Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 250,
                5000,
            ),
        ),
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 3), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
