import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';

const MAX_ITEMS_CAP = 1_000_000;

export const DEFAULT_MAX_ITEMS = 10_000;

/** First-run demo: one keyword + city, ten businesses. */
export const DEMO_TASK: NormalizedSearchTask = {
    taskIndex: 0,
    keyword: 'chamber of commerce',
    location: 'Los Angeles, CA',
    label: 'chamber of commerce | Los Angeles, CA',
    maxResults: 10,
};

function positiveInt(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String).map((entry) => entry.trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n]/)
            .map((entry) => entry.trim())
            .filter(Boolean);
    }
    return [];
}

/** Keep "Los Angeles, CA" together — never split a location on its comma. */
function asLocations(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String).map((entry) => entry.trim()).filter(Boolean);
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

function normalizeSearchTask(raw: SearchTaskInput, index: number, defaultMaxResults: number): NormalizedSearchTask | null {
    const keyword = (raw.keyword ?? '').trim();
    const location = (raw.location ?? '').trim();
    if (!keyword || !location) return null;
    return {
        taskIndex: index,
        keyword,
        location,
        label: `${keyword} | ${location}`,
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
        // Flat convenience keys still work for API callers.
        const keywords = asList((rawInput as Record<string, unknown>).keyword ?? '');
        const locations = asLocations((rawInput as Record<string, unknown>).location ?? '');
        if (keywords.length && locations.length) {
            for (const keyword of keywords) {
                for (const location of locations) {
                    tasks.push({
                        taskIndex: tasks.length,
                        keyword,
                        location,
                        label: `${keyword} | ${location}`,
                        maxResults: defaultMaxResults,
                    });
                }
            }
        }
    }

    if (!tasks.length) tasks = [{ ...DEMO_TASK, maxResults: defaultMaxResults }];

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const maxResultsPerTask = positiveInt(rawInput.maxResultsPerTask, 10);

    return {
        ...rawInput,
        enableSearch: rawInput.enableSearch !== false,
        searchTasks: buildSearchTasks(rawInput, maxResultsPerTask),
        maxResultsPerTask,
        maxPagesPerTask: Math.max(0, Math.min(positiveInt(rawInput.maxPagesPerTask ?? 0, 0), 200)),
        enableListingDetails: rawInput.enableListingDetails === true,
        listingIds: asList(rawInput.listingIds),
        listingUrls: asList(rawInput.listingUrls),
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        enableReviews: rawInput.enableReviews === true,
        maxReviewsPerBusiness: Math.max(1, Math.min(positiveInt(rawInput.maxReviewsPerBusiness ?? 10, 10), 50)),
        maxItems: Math.min(positiveInt(rawInput.maxItems, DEFAULT_MAX_ITEMS), MAX_ITEMS_CAP),
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 3), 8)),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(
                Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 250,
                5000,
            ),
        ),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
