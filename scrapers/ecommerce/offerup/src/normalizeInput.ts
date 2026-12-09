import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults,
 * sellerMaxListings, soldMaxItems, and the size of URL/ID lists). This
 * safety ceiling only applies when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Local distance values the marketplace supports, in miles. */
export const RADIUS_VALUES = ['5', '10', '20', '30', '50'] as const;

/**
 * Target area for Listing Search. Accepts a 5-digit US ZIP code, with an
 * optional ZIP+4 suffix that is trimmed off. Anything else is passed through
 * untouched so validation can report a clear message.
 */
export function normalizeLocation(raw?: string | null): string | undefined {
    const value = String(raw ?? '').trim();
    if (!value) return undefined;
    const zipMatch = value.match(/^(\d{5})(?:-\d{4})?$/);
    return zipMatch ? zipMatch[1] : value;
}

export function normalizeInput(input: ActorInput): ActorInput {
    const searchKeywords = input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword
          ? [input.searchKeyword]
          : [];

    const radiusRaw = String(input.searchRadius ?? '50').trim();
    const searchRadius = (RADIUS_VALUES as readonly string[]).includes(radiusRaw) ? radiusRaw : '50';

    return {
        ...input,
        searchKeywords,
        searchMaxResults: input.searchMaxResults ?? 10,
        searchRadius,
        searchLocation: normalizeLocation(input.searchLocation),
        sellerIds: (input.sellerIds ?? []).map((id) => String(id).trim()).filter(Boolean),
        sellerMaxListings: input.sellerMaxListings ?? 30,
        soldMaxItems: input.soldMaxItems ?? 30,
        listingUrls: input.listingUrls ?? [],
        listingIds: input.listingIds ?? [],
        scrapeUrls: input.scrapeUrls ?? [],
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
