import type { ActorInput, SearchTask } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults,
 * reviewsMaxPerBusiness, and the size of URL lists). This
 * safety ceiling only applies when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

function toTasks(input: ActorInput): SearchTask[] {
    if (input.searchTasks?.length) {
        return input.searchTasks
            .map((t) => ({ keyword: (t.keyword ?? '').trim(), location: (t.location ?? '').trim() }))
            .filter((t) => t.keyword && t.location);
    }
    const keywords = (input.searchKeywords ?? []).map((k) => k.trim()).filter(Boolean);
    const location = (input.searchLocation ?? '').trim();
    if (keywords.length && location) {
        return keywords.map((keyword) => ({ keyword, location }));
    }
    return [];
}

export function normalizeInput(input: ActorInput): ActorInput {
    return {
        ...input,
        searchTasks: toTasks(input),
        searchMaxResults: input.searchMaxResults ?? 10,
        businessUrls: input.businessUrls ?? [],
        reviewBusinessUrls: input.reviewBusinessUrls ?? [],
        reviewsMaxPerBusiness: input.reviewsMaxPerBusiness ?? 20,
        scrapeUrls: input.scrapeUrls ?? [],
        searchFetchLeadDetails: input.searchFetchLeadDetails === true,
        discoverEmails: input.discoverEmails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
