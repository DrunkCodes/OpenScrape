import type { ActorInput, WalmartCountryCode } from './types.js';
import { extractItemIdFromUrl } from './utils/parsing.js';

function resolveCountry(c?: string): WalmartCountryCode {
    const v = (c || 'US').toUpperCase();
    if (v === 'CA' || v.includes('CANADA')) return 'CA';
    return 'US';
}

/** Normalize Walmart actor input (Phase 1+). */
export function normalizeInput(input: ActorInput): ActorInput {
    const country = resolveCountry(input.country as any);

    return {
        ...input,
        country,
        searchKeywords: input.searchKeywords?.length ? input.searchKeywords : [],
        itemIds: input.itemIds ?? [],
        productUrls: input.productUrls ?? [],
        reviewItemIds: input.reviewItemIds ?? [],
        scrapeUrls: input.scrapeUrls ?? [],
    } as ActorInput;
}

/** Helper used by some features for extracting Walmart numeric IDs */
export function itemIdsFromInput(input: ActorInput): string[] {
    const direct = (input.itemIds || []).map(String);
    const fromUrls = (input.productUrls || []).map((u: string) => extractItemIdFromUrl(u)).filter(Boolean) as string[];
    return [...new Set([...direct, ...fromUrls])];
}
