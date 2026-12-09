import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults,
 * storeMaxListings, and the size of URL/ID lists). This safety ceiling only
 * applies when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

export function normalizeInput(input: ActorInput): ActorInput {
    const searchKeywords = input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword
          ? [input.searchKeyword]
          : [];

    return {
        ...input,
        searchKeywords,
        searchMaxResults: input.searchMaxResults ?? 10,
        storeUrls: input.storeUrls ?? [],
        storeMaxListings: input.storeMaxListings ?? 30,
        listingUrls: input.listingUrls ?? [],
        listingIds: input.listingIds ?? [],
        scrapeUrls: input.scrapeUrls ?? [],
        watchlist: input.watchlist ?? [],
        watchlistIds: input.watchlistIds ?? [],
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
