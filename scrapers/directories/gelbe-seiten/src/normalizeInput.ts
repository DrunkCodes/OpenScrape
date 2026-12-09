import type { ActorInput, NormalizedInput, NormalizedSearchTask } from './types.js';

/**
 * Hard ceiling on dataset rows for one run when the owner sets nothing.
 *
 * Deliberately not a user-facing input field: per-search "Max results" is the
 * control users understand, and a second visible cap only caused truncated
 * runs. The owner keeps the lever through the `RUN_MAX_ITEMS` env var.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Owner-configured ceiling only; input values are intentionally not honoured. */
function resolveRunMaxItems(): number {
    const fromEnv = Number.parseInt(process.env.RUN_MAX_ITEMS ?? '', 10);
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_RUN_MAX_ITEMS;
}

/** Fill defaults on one city-mode task. */
function normCityTask(t: { category?: string; city?: string; maxResults?: number }): NormalizedSearchTask {
    return {
        mode: 'city',
        term: (t.category || '').trim(),
        city: (t.city || '').trim(),
        maxResults: t.maxResults,
    };
}

/** Fill defaults on one keyword-mode task. */
function normKeywordTask(t: { keyword?: string; maxResults?: number }): NormalizedSearchTask {
    return {
        mode: 'keyword',
        term: (t.keyword || '').trim(),
        city: '',
        maxResults: t.maxResults,
    };
}

/**
 * Fill input defaults and merge the two search groups. City-mode tasks come
 * first (the primary, default-on group), then keyword-mode tasks. Legacy
 * single-task convenience fields (category/city) and the old `enableSearch`
 * master switch are honoured so previously saved inputs keep working.
 */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    // Legacy master switch: it can only turn searching off, never on.
    const legacyMasterOff = raw.enableSearch === false;

    const enableKeywordSearch = !legacyMasterOff && raw.enableKeywordSearch === true;
    const enableCitySearch = !legacyMasterOff && raw.enableCitySearch !== false;
    const citySearchExplicit = enableCitySearch && raw.enableCitySearch === true;

    // City group: explicit tasks, or the legacy single-search convenience fields.
    let cityTasks: NormalizedSearchTask[] = [];
    if (enableCitySearch) {
        if (raw.cityTasks?.length) {
            cityTasks = raw.cityTasks.map(normCityTask).filter((t) => t.term && t.city);
        } else if (raw.category || raw.city) {
            cityTasks = [normCityTask({ category: raw.category, city: raw.city })].filter((t) => t.term && t.city);
        }
    }

    // Keyword group
    const keywordTasks: NormalizedSearchTask[] = enableKeywordSearch
        ? (raw.keywordTasks ?? []).map(normKeywordTask).filter((t) => t.term)
        : [];

    // City tasks first: the default run is city-based, keyword sweeps come after.
    const searchTasks = [...cityTasks, ...keywordTasks];

    const enrichmentMaster = raw.enableEnrichment === true;

    return {
        enableSearch: searchTasks.length > 0,
        enableCitySearch,
        citySearchExplicit,
        cityTasks,
        enableKeywordSearch,
        keywordTasks,
        searchTasks,
        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        scrapeUrls: (raw.scrapeUrls ?? []).map((u) => String(u).trim()).filter(Boolean),
        enableEnrichment: enrichmentMaster,
        enableListingDetails: enrichmentMaster && raw.enableListingDetails === true,
        enableLeadDetails: enrichmentMaster && raw.enableLeadDetails === true,
        enableReviews: enrichmentMaster && raw.enableReviews === true,
        maxItems: resolveRunMaxItems(),
        concurrency: raw.concurrency ?? 2,
        webhookUrl: raw.webhookUrl?.trim() || '',
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
