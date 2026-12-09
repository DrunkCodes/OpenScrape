import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (searchMaxResults,
 * tradesMaxPerMarket, activityMaxPerWallet, and the size of slug/ID/URL lists).
 * This safety ceiling only applies when nothing else stops the run.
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
        searchIncludeClosed: input.searchIncludeClosed === true,
        searchFetchFullDetails: input.searchFetchFullDetails === true,
        marketSlugs: input.marketSlugs ?? [],
        conditionIds: input.conditionIds ?? [],
        marketUrls: input.marketUrls ?? [],
        includeOrderBook: input.includeOrderBook === true,
        tradesMaxPerMarket: input.tradesMaxPerMarket ?? 30,
        walletAddresses: input.walletAddresses ?? [],
        activityMaxPerWallet: input.activityMaxPerWallet ?? 50,
        positionsMaxPerWallet: input.positionsMaxPerWallet ?? 50,
        scrapeUrls: input.scrapeUrls ?? [],
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
