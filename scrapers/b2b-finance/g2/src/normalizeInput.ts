import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults,
 * categoryMaxResults, maxReviewsPerProduct and the size of URL lists). This
 * safety ceiling only applies when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Primary cap — a demo run of 10 rows in a few seconds. */
export const DEFAULT_SEARCH_MAX_RESULTS = 10;

function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return [...new Set(value.map(String).map((s) => s.trim()).filter(Boolean))];
    }
    if (typeof value === 'string' && value.trim()) {
        return [...new Set(value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
    }
    return [];
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function normalizeTask(raw: SearchTaskInput, index: number, defaultMaxResults: number): NormalizedSearchTask | null {
    const query = String(raw.query ?? '').trim();
    if (!query) return null;
    return {
        taskIndex: index,
        label: query,
        query,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(input: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(input.searchTasks) && input.searchTasks.length) {
        tasks = input.searchTasks
            .map((task, index) => normalizeTask(task ?? {}, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    // Legacy flat keys are still accepted for single-task runs.
    if (!tasks.length) {
        const legacy = input.searchKeywords?.length ? input.searchKeywords : input.searchKeyword ? [input.searchKeyword] : [];
        tasks = legacy
            .map((keyword, index) => normalizeTask({ query: keyword, maxResults: defaultMaxResults }, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const searchMaxResults = positiveInt(input.searchMaxResults, DEFAULT_SEARCH_MAX_RESULTS);

    return {
        ...input,
        enableProductSearch: input.enableProductSearch !== false,
        searchTasks: buildSearchTasks(input, searchMaxResults),
        searchMaxResults,
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        enableCategoryBrowse: input.enableCategoryBrowse === true,
        categories: asList(input.categories),
        categoryMaxResults: positiveInt(input.categoryMaxResults, 10),
        enableReviews: input.enableReviews === true,
        reviewProducts: asList(input.reviewProducts),
        maxReviewsPerProduct: Math.max(1, Math.min(positiveInt(input.maxReviewsPerProduct, 10), 500)),
        enableScrapeByUrl: input.enableScrapeByUrl === true,
        scrapeUrls: asList(input.scrapeUrls),
        maxItems: positiveInt(input.maxItems, DEFAULT_RUN_MAX_ITEMS),
        concurrency: Math.max(1, Math.min(positiveInt(input.concurrency, 3), 8)),
        country: String(input.country ?? 'US').trim().toUpperCase() || 'US',
        webhookUrl: String(input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
