import type {
    ActorInput,
    MarketRegion,
    NormalizedInput,
    NormalizedSearchTask,
    SearchTaskInput,
} from './types.js';

/** Safety ceiling — per-feature limits normally stop the run first. */
export const DEFAULT_RUN_MAX_ITEMS = 100_000;

function positiveInt(value: number | undefined, fallback: number): number {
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

function normalizeSearchTask(
    raw: SearchTaskInput,
    index: number,
    defaultMaxResults: number,
): NormalizedSearchTask | null {
    const keyword = (raw.keyword ?? '').trim();
    const location = (raw.location ?? '').trim();
    if (!keyword || !location) return null;
    return {
        taskIndex: index,
        label: `${keyword} | ${location}`,
        keyword,
        location,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

const DEFAULT_DEMO_TASKS: NormalizedSearchTask[] = [
    { taskIndex: 0, label: 'plumbers | New York, NY', keyword: 'plumbers', location: 'New York, NY', maxResults: 10 },
];

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length) {
        tasks = rawInput.searchTasks
            .map((task, index) => normalizeSearchTask(task, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    // Empty input still runs a useful demo.
    if (!tasks.length) tasks = DEFAULT_DEMO_TASKS.map((t) => ({ ...t }));

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const searchMaxResults = positiveInt(rawInput.searchMaxResults, 10);
    const region: MarketRegion = rawInput.region === 'CA' ? 'CA' : 'US';

    const sort = rawInput.searchSort;

    return {
        ...rawInput,
        region,
        enableBusinessSearch: rawInput.enableBusinessSearch !== false,
        searchTasks: buildSearchTasks(rawInput, searchMaxResults),
        searchMaxResults,
        searchSort: sort === 'distance' || sort === 'rating' || sort === 'a_to_z' || sort === 'z_to_a' ? sort : 'relevance',
        searchAccreditedOnly: rawInput.searchAccreditedOnly === true,
        searchFetchFullDetails: rawInput.searchFetchFullDetails === true,
        discoverWebsiteEmails: rawInput.discoverWebsiteEmails !== false,
        enableBusinessDetails: rawInput.enableBusinessDetails === true,
        profileUrls: asList(rawInput.profileUrls),
        enableReviewsComplaints: rawInput.enableReviewsComplaints === true,
        reviewsMaxItems: Math.min(positiveInt(rawInput.reviewsMaxItems, 10), 200),
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        maxItems: Math.min(positiveInt(rawInput.maxItems, DEFAULT_RUN_MAX_ITEMS), DEFAULT_RUN_MAX_ITEMS),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(
                Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 900,
                5000,
            ),
        ),
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 4), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
