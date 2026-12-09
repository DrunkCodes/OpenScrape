import type { ActorInput } from './types.js';

/** Fill defaults and clean up user input before validation. */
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
        searchSort: input.searchSort ?? 'newest',
        listingIds: input.listingIds ?? [],
        sellerIds: (input.sellerIds ?? []).map((s) => String(s).trim()).filter(Boolean),
        closetMaxListings: input.closetMaxListings ?? 50,
        closetCategories: input.closetCategories ?? [],
        soldKeywords: input.soldKeywords ?? [],
        soldDaysBack: input.soldDaysBack ?? 7,
        soldMaxItems: input.soldMaxItems ?? 50,
        scrapeUrls: input.scrapeUrls ?? [],
        scrapeMaxPages: input.scrapeMaxPages ?? 3,
        webhookUrl: (input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
