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
        searchSort: input.searchSort ?? 'relevance',
        sellerIds: (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean),
        sellerMaxListings: input.sellerMaxListings ?? 30,
        soldMaxItems: input.soldMaxItems ?? 30,
        listingUrls: input.listingUrls ?? [],
        listingIds: (input.listingIds ?? []).map((id) => String(id).trim()).filter(Boolean),
        // 0 / unset keeps the safety ceiling; any positive value bounds the run.
        maxItems: input.maxItems && input.maxItems > 0 ? Math.min(input.maxItems, 1_000_000) : undefined,
        scrapeUrls: input.scrapeUrls ?? [],
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        // Grading labels tag rows; they never narrow the search.
        labelLuxuryBrands: input.labelLuxuryBrands === true,
        labelMinDiscountPercent: input.labelMinDiscountPercent && input.labelMinDiscountPercent > 0
            ? Math.min(Math.round(input.labelMinDiscountPercent), 95)
            : undefined,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
