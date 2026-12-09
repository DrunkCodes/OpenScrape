import type { ActorInput, DepopCountryCode } from './types.js';

export function normalizeInput(input: ActorInput): ActorInput {
    const country = resolveCountry(input.country ?? 'US');

    const searchKeywords = input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword
          ? [input.searchKeyword]
          : [];

    return {
        ...input,
        country,
        searchKeywords,
        searchMaxResults: input.searchMaxResults ?? 10,
        sellerUsernames: input.sellerUsernames ?? [],
        listingUrls: input.listingUrls ?? [],
        listingSlugs: input.listingSlugs ?? [],
        scrapeUrls: input.scrapeUrls ?? [],
        trendingMaxItems: input.trendingMaxItems ?? 30,
        searchFetchFullDetails: input.searchFetchFullDetails === true || input.enrichResults === true,
        extractSellerContacts: input.extractSellerContacts ?? true,
        includeSoldHistory: input.includeSoldHistory ?? true,
        includeShippingDetails: input.includeShippingDetails ?? true,
        webhookUrl: (input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

export function resolveCountry(country: string): DepopCountryCode {
    const upper = country.toUpperCase();
    if (upper === 'GB' || upper === 'UK') return 'UK';
    if (upper === 'AU' || upper === 'AUS') return 'AU';
    return 'US';
}
