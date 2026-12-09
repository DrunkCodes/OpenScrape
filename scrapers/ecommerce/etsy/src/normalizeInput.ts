import type { ActorInput } from './types.js';
export const DEFAULT_RUN_MAX_ITEMS = Number.MAX_SAFE_INTEGER;
export const DEMO_KEYWORDS = ['carhartt detroit jacket', 'vintage 90s levis 501', 'patagonia fleece'];
const lists = (value: string[] | undefined): string[] => value?.map((x) => x.trim()).filter(Boolean) ?? [];
export function normalizeInput(input: ActorInput): ActorInput {
    return {
        ...input,
        country: (input.country ?? 'US').trim().toUpperCase(),
        enableListingSearch: input.enableListingSearch ?? true,
        searchKeywords: input.searchKeywords === undefined ? [...DEMO_KEYWORDS] : lists(input.searchKeywords),
        searchMaxResults: input.searchMaxResults ?? 10,
        sellerMaxListings: input.sellerMaxListings ?? 10,
        soldMaxItems: input.soldMaxItems ?? 10,
        scrapeMaxResults: input.scrapeMaxResults ?? 10,
        searchSort: input.searchSort ?? 'relevance',
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        etsyApiKey: input.etsyApiKey?.trim() ? input.etsyApiKey.trim() : undefined,
        listingUrls: lists(input.listingUrls),
        listingIds: lists(input.listingIds),
        sellerShopNames: lists(input.sellerShopNames),
        scrapeUrls: lists(input.scrapeUrls),
        webhookFormat: input.webhookFormat ?? 'json',
    };
}
