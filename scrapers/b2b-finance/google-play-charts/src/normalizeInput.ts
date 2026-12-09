import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults,
 * chartsMaxResults, developerMaxApps, and the size of ID/URL lists). This
 * safety ceiling only applies when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

export function normalizeInput(input: ActorInput): ActorInput {
    const searchQueries = input.searchQueries?.length
        ? input.searchQueries
        : input.searchQuery
          ? [input.searchQuery]
          : [];

    return {
        ...input,
        searchQueries,
        searchMaxResults: input.searchMaxResults ?? 10,
        chartCollections: input.chartCollections?.length ? input.chartCollections : ['top_free'],
        chartCategory: input.chartCategory ?? 'GAME',
        chartsMaxResults: input.chartsMaxResults ?? 10,
        appUrls: input.appUrls ?? [],
        appIds: input.appIds ?? [],
        developerIds: input.developerIds ?? [],
        developerUrls: input.developerUrls ?? [],
        developerMaxApps: input.developerMaxApps ?? 30,
        similarAppIds: input.similarAppIds ?? [],
        similarAppUrls: input.similarAppUrls ?? [],
        similarMaxResults: input.similarMaxResults ?? 10,
        reviewAppIds: input.reviewAppIds ?? [],
        reviewUrls: input.reviewUrls ?? [],
        reviewsMaxPerApp: input.reviewsMaxPerApp ?? 10,
        reviewsSort: input.reviewsSort ?? 'most_helpful',
        scrapeUrls: input.scrapeUrls ?? [],
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        chartsFetchFullDetails: input.chartsFetchFullDetails === true,
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
