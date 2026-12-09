import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults,
 * sellerMaxListings, soldMaxItems, and the size of URL/ID lists). This
 * safety ceiling only applies when nothing else stops the run.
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
        country: (input.country ?? 'US').toString().toUpperCase(),
        searchKeywords,
        searchMaxResults: input.searchMaxResults ?? 10,
        sellerUsernames: input.sellerUsernames ?? [],
        sellerMaxListings: input.sellerMaxListings ?? 30,
        soldItemUrls: input.soldItemUrls ?? [],
        soldItemIds: input.soldItemIds ?? [],
        soldMaxItems: input.soldMaxItems ?? 30,
        listingUrls: input.listingUrls ?? [],
        listingIds: input.listingIds ?? [],
        scrapeUrls: input.scrapeUrls ?? [],
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
