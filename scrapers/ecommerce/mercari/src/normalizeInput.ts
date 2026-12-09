import type { ActorInput } from './types.js';

/**
 * Normalise raw input into a fully-populated ActorInput with safe defaults.
 */
export function normalizeInput(raw: ActorInput): ActorInput {
    const input: ActorInput = { ...raw };

    // Merge single keyword into array
    if (input.searchKeyword?.trim() && (!input.searchKeywords || !input.searchKeywords.length)) {
        input.searchKeywords = [input.searchKeyword.trim()];
    }

    // Merge itemUrls into itemIds if they are bare IDs
    if (input.itemUrls?.length && (!input.itemIds || !input.itemIds.length)) {
        input.itemIds = input.itemUrls;
    }

    // Default: enable listing search
    if (
        input.enableListingSearch === undefined &&
        input.enableListingDetails === undefined &&
        input.enableClosetListings === undefined &&
        input.enableSellerProfile === undefined &&
        input.enableSoldHistory === undefined &&
        input.enableScrapeByUrl === undefined
    ) {
        input.enableListingSearch = true;
    }

    // Ensure arrays exist
    input.searchKeywords ??= [];
    input.itemIds ??= [];
    input.itemUrls ??= [];
    input.sellerIds ??= [];
    input.sellerUsernames ??= [];
    input.scrapeUrls ??= [];

    // Merge sellerUsernames into sellerIds if only usernames provided
    if (input.sellerUsernames?.length && !input.sellerIds?.length) {
        input.sellerIds = input.sellerUsernames;
    }

    return input;
}
