import type {
    ActorInput,
    NormalizedInput,
    NormalizedSearchTask,
    SearchTaskInput,
} from './types.js';

const MAX_ITEMS_CAP = 1_000_000;

export const DEFAULT_MAX_ITEMS = 10_000;

function positiveInt(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function asList(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof v === 'string' && v.trim()) {
        return v
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

/** Keep "Paris 75015" as one location — never split on the space. */
function asLocations(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof v === 'string' && v.trim()) {
        if ((/[;\n]/.test(v))) {
            return v
                .split(/[;\n]/)
                .map((s) => s.trim())
                .filter(Boolean);
        }
        return [v.trim()];
    }
    return [];
}

function normalizeSearchTask(
    raw: SearchTaskInput,
    index: number,
    defaultMaxResults: number,
): NormalizedSearchTask | null {
    const activity = (raw.activity ?? '').trim() || 'plombier';
    const location = (raw.location ?? '').trim();
    if (!location) return null;
    return {
        taskIndex: index,
        label: `${activity} | ${location}`,
        activity,
        location,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(
    rawInput: ActorInput,
    defaultMaxResults: number,
): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length) {
        tasks = rawInput.searchTasks
            .map((task, index) => normalizeSearchTask(task, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    if (!tasks.length) {
        // Simple-search mode: flat keys still accepted for API users.
        const activities = asList((rawInput as Record<string, unknown>).activity ?? (rawInput as Record<string, unknown>).searchActivity ?? '');
        const locations = asLocations((rawInput as Record<string, unknown>).searchLocation ?? (rawInput as Record<string, unknown>).location ?? '');
        const acts = activities.length ? activities : ['plombier'];
        const locs = locations.length ? locations : ['Paris 75015'];
        for (const activity of acts) {
            for (const location of locs) {
                tasks.push({
                    taskIndex: tasks.length,
                    activity,
                    location,
                    label: `${activity} | ${location}`,
                    maxResults: defaultMaxResults,
                });
            }
        }
    }

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const maxResultsPerTask = positiveInt(rawInput.maxResultsPerTask, 10);

    return {
        ...rawInput,
        enableSearch: rawInput.enableSearch !== false,
        searchTasks: buildSearchTasks(rawInput, maxResultsPerTask),
        maxResultsPerTask,
        enableListingDetails: rawInput.enableListingDetails === true,
        listingIds: asList(rawInput.listingIds),
        listingUrls: asList(rawInput.listingUrls),
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        enableLeadDetails: rawInput.enableLeadDetails === true,
        enableReviews: rawInput.enableReviews === true,
        maxReviewsPerBusiness: positiveInt(rawInput.maxReviewsPerBusiness ?? 10, 10),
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
