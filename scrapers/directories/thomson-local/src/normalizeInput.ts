import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';
import { normalizeKeyword, normalizeLocation } from './utils/slugs.js';

const MAX_ITEMS_CAP = 1_000_000;

const DEFAULT_KEYWORD = 'plumbers';
const DEFAULT_LOCATION = 'Bristol';

function slugify(value: string): string {
    return String(value || '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function normalizeTask(
    raw: SearchTaskInput,
    index: number,
    defaultMaxResults: number,
): NormalizedSearchTask | null {
    const keywordInput = String(raw.keyword ?? raw.trade ?? '').trim();
    const locationInput = String(raw.location ?? '').trim();
    if (!keywordInput || !locationInput) return null;

    const keyword = normalizeKeyword(keywordInput);
    const location = normalizeLocation(locationInput);
    if (!keyword || !location) return null;

    return {
        taskIndex: index,
        label: `${keywordInput} | ${locationInput}`,
        keyword: keywordInput,
        location: locationInput,
        keywordSlug: slugify(keywordInput) || 'businesses',
        locationSlug: slugify(locationInput) || 'uk',
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length) {
        tasks = rawInput.searchTasks
            .map((task, index) => normalizeTask(task, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    // Truly empty input (no task keys at all, e.g. API call with {}) still
    // runs a useful demo instead of failing validation.
    // NB: key presence (not length) counts — an explicitly emptied task list
    // must still fail validation; only a wholly absent task config demos.
    const hasAnyTaskKeys = Boolean(
        rawInput.searchTasks !== undefined || rawInput.keyword || rawInput.trade || rawInput.location
    );
    if (!tasks.length && !hasAnyTaskKeys && !asList(rawInput.scrapeUrls).length) {
        const demo = normalizeTask(
            { keyword: DEFAULT_KEYWORD, location: DEFAULT_LOCATION, maxResults: defaultMaxResults },
            0,
            defaultMaxResults,
        );
        if (demo) tasks = [demo];
    }

    // Legacy single-task keys (keyword/trade + location) are still accepted.
    if (!tasks.length && (rawInput.keyword || rawInput.trade || rawInput.location)) {
        const single = normalizeTask(
            {
                keyword: rawInput.keyword ?? rawInput.trade ?? DEFAULT_KEYWORD,
                location: rawInput.location ?? DEFAULT_LOCATION,
                maxResults: defaultMaxResults,
            },
            0,
            defaultMaxResults,
        );
        if (single) tasks = [single];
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
        maxPagesPerTask: positiveInt(rawInput.maxPagesPerTask, 5),
        enableBusinessDetails: rawInput.enableBusinessDetails !== false,
        maxReviewsPerBusiness: Math.max(
            0,
            Math.min(positiveInt(rawInput.maxReviewsPerBusiness ?? 3, 3), 20),
        ),
        enableContactDiscovery: rawInput.enableContactDiscovery === true,
        fetchEmails: rawInput.fetchEmails === true,
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        maxItems: Math.min(positiveInt(rawInput.maxItems, 10_000), MAX_ITEMS_CAP),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(
                Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 800,
                5000,
            ),
        ),
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 4), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
