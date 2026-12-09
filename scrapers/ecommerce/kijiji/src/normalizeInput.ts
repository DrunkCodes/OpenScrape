import type { ActorInput, SearchTask } from './types.js';

/**
 * Run volume is controlled per feature section (search tasks, sellerMaxListings,
 * soldMaxItems, and the size of URL/ID lists). This safety ceiling only applies
 * when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Clamp + trim one search task; tasks without a keyword are dropped. */
function normalizeTask(raw: SearchTask, fallbackMax: number): SearchTask | null {
    const keyword = typeof raw?.keyword === 'string' ? raw.keyword.trim() : '';
    if (!keyword) return null;
    const location = typeof raw?.location === 'string' ? raw.location.trim() : '';
    const category = typeof raw?.category === 'string' ? raw.category.trim() : '';
    const maxRaw = typeof raw?.maxResults === 'number' ? raw.maxResults : Number.NaN;
    return {
        keyword,
        ...(location ? { location } : {}),
        ...(category ? { category } : {}),
        maxResults: Number.isFinite(maxRaw)
            ? Math.min(Math.max(Math.floor(maxRaw), 1), 200)
            : fallbackMax,
    };
}

export function normalizeInput(input: ActorInput): ActorInput {
    const searchKeywords = input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword
          ? [input.searchKeyword]
          : [];

    const fallbackMax = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const searchTasks = (input.searchTasks ?? [])
        .map((t) => normalizeTask(t, fallbackMax))
        .filter((t): t is SearchTask => t !== null);

    return {
        ...input,
        searchKeywords,
        searchTasks,
        searchCategories: input.searchCategories ?? [],
        searchLocations: input.searchLocations ?? [],
        newlyListedOnly: input.newlyListedOnly === true,
        searchMaxAgeDays: input.searchMaxAgeDays ?? 7,
        searchMaxResults: fallbackMax,
        sellerUsernames: input.sellerUsernames ?? [],
        sellerMaxListings: input.sellerMaxListings ?? 30,
        soldMaxItems: input.soldMaxItems ?? 30,
        listingUrls: input.listingUrls ?? [],
        listingIds: input.listingIds ?? [],
        scrapeUrls: input.scrapeUrls ?? [],
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
