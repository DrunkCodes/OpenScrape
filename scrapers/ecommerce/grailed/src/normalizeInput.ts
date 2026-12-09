import type { ActorInput, NormalizedInput } from './types.js';

export function normalizeInput(input: ActorInput): NormalizedInput {
    const searchKeywords = (input.searchKeywords ?? [])
        .map((k) => k.trim())
        .filter(Boolean);

    return {
        ...input,
        enableListingSearch: input.enableListingSearch !== false,
        searchKeywords,
        searchMaxResults: clamp(input.searchMaxResults ?? 10, 1, 200, 10),
        searchDesigner: (input.searchDesigner ?? '').trim(),
        searchSize: (input.searchSize ?? '').trim(),
        searchCondition: input.searchCondition ?? '',
        searchDepartment: input.searchDepartment ?? '',
        searchStrata: input.searchStrata ?? '',
        searchSort: input.searchSort ?? 'relevance',
        searchSoldOnly: input.searchSoldOnly === true,
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        enableListingDetails: input.enableListingDetails === true,
        listingUrls: input.listingUrls ?? [],
        enableClosetListings: input.enableClosetListings === true,
        enableSellerProfile: input.enableSellerProfile === true,
        enableSoldComps: input.enableSoldComps === true,
        sellerUsernames: (input.sellerUsernames ?? []).map((u) => u.replace(/^@/, '').trim()).filter(Boolean),
        sellerMaxListings: clamp(input.sellerMaxListings ?? 30, 1, 500, 30),
        soldMaxItems: clamp(input.soldMaxItems ?? 30, 1, 200, 30),
        soldKeywords: (input.soldKeywords ?? []).map((k) => k.trim()).filter(Boolean),
        enableScrapeByUrl: input.enableScrapeByUrl === true,
        scrapeUrls: input.scrapeUrls ?? [],
        scrapeMaxPages: clamp(input.scrapeMaxPages ?? 3, 1, 20, 3),
        includeRaw: input.includeRaw === true,
        webhookUrl: (input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

function clamp(value: number, min: number, max: number, fallback: number): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(Math.floor(n), min), max);
}

/**
 * Derive the run's total budget from the per-section caps — there is no
 * separate global cap input. Each enabled feature contributes its own bound:
 * search (keywords × max per keyword), details (one per URL/ID), closets
 * (sellers × max per closet), profiles (one per seller), sold comps
 * (keywords + sellers × max per seller), and URL scrape (URLs × pages).
 */
export function deriveMaxItems(input: NormalizedInput): number {
    let budget = 0;
    if (input.enableListingSearch) {
        budget += Math.max(input.searchKeywords.length, 0) * input.searchMaxResults;
    }
    if (input.enableListingDetails) {
        budget += input.listingUrls.length;
    }
    if (input.enableClosetListings) {
        budget += input.sellerUsernames.length * input.sellerMaxListings;
    }
    if (input.enableSellerProfile) {
        budget += input.sellerUsernames.length;
    }
    if (input.enableSoldComps) {
        budget += (input.soldKeywords.length + input.sellerUsernames.length) * input.soldMaxItems;
    }
    if (input.enableScrapeByUrl) {
        budget += input.scrapeUrls.length * input.scrapeMaxPages * 100;
    }
    return Math.max(budget, 1);
}
