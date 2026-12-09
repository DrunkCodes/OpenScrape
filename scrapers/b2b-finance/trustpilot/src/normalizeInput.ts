import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';
import { normalizeCategory } from './utils/slugs.js';

const MAX_ITEMS_CAP = 1_000_000;
const DEFAULT_QUERY = 'airbnb';

function positiveOrZero(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(0, Math.floor(value));
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return [...new Set(value.map(String).map((s) => s.trim()).filter(Boolean))];
    }
    if (typeof value === 'string' && value.trim()) {
        return [...new Set(value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
    }
    return [];
}

function normalizeTask(raw: SearchTaskInput, index: number, defaultMaxResults: number): NormalizedSearchTask | null {
    const query = String(raw.query ?? '').trim();
    if (!query) return null;
    const country = String(raw.country ?? '').trim().toLowerCase();
    return {
        taskIndex: index,
        label: country ? `${query} | ${country.toUpperCase()}` : query,
        query,
        country,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length) {
        tasks = rawInput.searchTasks
            .map((task, index) => normalizeTask(task ?? {}, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    // Legacy single-task key is still accepted.
    if (!tasks.length && rawInput.query) {
        const single = normalizeTask(
            { query: rawInput.query, maxResults: defaultMaxResults },
            0,
            defaultMaxResults,
        );
        if (single) tasks = [single];
    }

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const searchMaxResults = positiveInt(rawInput.searchMaxResults, 10);

    return {
        ...rawInput,
        enableCompanySearch: rawInput.enableCompanySearch !== false,
        searchTasks: buildSearchTasks(rawInput, searchMaxResults),
        searchMaxResults,
        maxPagesPerTask: positiveInt(rawInput.maxPagesPerTask, 3),
        enableCompanyDetails: rawInput.enableCompanyDetails !== false,
        enableCategoryBrowse: rawInput.enableCategoryBrowse === true,
        categories: asList(rawInput.categories).map(normalizeCategory).filter(Boolean),
        categoryMaxResults: positiveInt(rawInput.categoryMaxResults, 50),
        enableReviews: rawInput.enableReviews === true,
        reviewUrls: asList(rawInput.reviewUrls),
        maxReviewsPerCompany: Math.min(positiveOrZero(rawInput.maxReviewsPerCompany, 30), 500),
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        maxItems: Math.min(positiveInt(rawInput.maxItems, 1000), MAX_ITEMS_CAP),
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 8), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

export { DEFAULT_QUERY };
