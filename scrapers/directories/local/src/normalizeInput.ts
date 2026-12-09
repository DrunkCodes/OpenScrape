import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults and the
 * size of URL lists). This safety ceiling only applies when nothing else
 * stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

export function normalizeInput(input: ActorInput): ActorInput {
    return {
        ...input,
        searchKeywords: (input.searchKeywords ?? []).map((k) => k.trim()).filter(Boolean),
        searchMaxResults: input.searchMaxResults ?? 10,
        categoryUrls: input.categoryUrls ?? [],
        reviewUrls: input.reviewUrls ?? [],
        scrapeUrls: input.scrapeUrls ?? [],
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
