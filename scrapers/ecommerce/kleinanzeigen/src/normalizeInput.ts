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
        searchKeywords,
        searchMaxResults: input.searchMaxResults ?? 10,
        sellerIds: (input.sellerIds ?? []).map((s) => s.trim()).filter(Boolean),
        sellerMaxListings: input.sellerMaxListings ?? 30,
        soldMaxItems: input.soldMaxItems ?? 30,
        listingUrls: (input.listingUrls ?? []).map((u) => u.trim()).filter(Boolean),
        listingIds: (input.listingIds ?? []).map((i) => i.trim()).filter(Boolean),
        scrapeUrls: (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean),
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        searchLeadDetails: input.searchLeadDetails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
