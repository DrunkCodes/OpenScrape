import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per section (searchMaxResults per term + location,
 * review caps, and the size of URL lists). This safety ceiling only applies
 * when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 20_000;

export const DEFAULT_SEARCH_TERMS = ['plumber', 'roofing contractor'];
export const DEFAULT_SEARCH_LOCATIONS = ['New York, NY'];

export function normalizeInput(input: ActorInput): Required<Pick<ActorInput,
    | 'enableBusinessSearch'
    | 'searchTerms'
    | 'searchLocations'
    | 'searchMaxResults'
    | 'searchIncludeSponsored'
    | 'searchFetchFullDetails'
    | 'enrichLeadDetails'
    | 'leadDetailsSiteLookups'
    | 'enableBusinessDetails'
    | 'businessUrls'
    | 'enableReviews'
    | 'reviewBusinessUrls'
    | 'maxReviewsPerBusiness'
    | 'enableScrapeByUrl'
    | 'scrapeUrls'
    | 'webhookFormat'
>> & ActorInput {
    return {
        ...input,
        enableBusinessSearch: input.enableBusinessSearch !== false,
        searchTerms: cleanList(input.searchTerms),
        searchLocations: cleanList(input.searchLocations),
        searchMaxResults: clampInt(input.searchMaxResults, 1, 200, 10),
        searchIncludeSponsored: input.searchIncludeSponsored === true,
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        enrichLeadDetails: input.enrichLeadDetails === true,
        leadDetailsSiteLookups: clampInt(input.leadDetailsSiteLookups, 1, 6, 3),
        enableBusinessDetails: input.enableBusinessDetails === true,
        businessUrls: cleanList(input.businessUrls),
        enableReviews: input.enableReviews === true,
        reviewBusinessUrls: cleanList(input.reviewBusinessUrls),
        maxReviewsPerBusiness: clampInt(input.maxReviewsPerBusiness, 1, 100, 10),
        enableScrapeByUrl: input.enableScrapeByUrl === true,
        scrapeUrls: cleanList(input.scrapeUrls),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

function cleanList(values: string[] | undefined): string[] {
    return (values ?? []).map((v) => String(v ?? '').trim()).filter(Boolean);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(Math.max(Math.trunc(parsed), min), max);
}
