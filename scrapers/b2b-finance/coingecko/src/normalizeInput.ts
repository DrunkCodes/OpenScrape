import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (topCoinsLimit,
 * coinSearchMaxResults, exchangesLimit, and the size of id/URL lists). This
 * safety ceiling only applies when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

function clamp(n: number | undefined, fallback: number, min: number, max: number): number {
    if (n === undefined || n === null || !Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(n)));
}

export function normalizeInput(input: ActorInput): ActorInput {
    return {
        ...input,
        vsCurrency: (input.vsCurrency ?? 'usd').toString().toLowerCase() || 'usd',
        topCoinsLimit: clamp(input.topCoinsLimit, 10, 1, 250),
        topCoinsOrder: input.topCoinsOrder ?? 'market_cap_desc',
        topCoinsCategory: (input.topCoinsCategory ?? '').toString().trim(),
        topCoinsFetchFullDetails: input.topCoinsFetchFullDetails === true,
        searchQueries: (input.searchQueries ?? []).map((q) => String(q).trim()).filter(Boolean),
        coinSearchMaxResults: clamp(input.coinSearchMaxResults, 10, 1, 25),
        coinSearchFetchFullDetails: input.coinSearchFetchFullDetails === true,
        coinIds: (input.coinIds ?? []).map((c) => String(c).trim()).filter(Boolean),
        coinUrls: (input.coinUrls ?? []).map((c) => String(c).trim()).filter(Boolean),
        exchangesLimit: clamp(input.exchangesLimit, 10, 1, 100),
        scrapeUrls: (input.scrapeUrls ?? []).map((u) => String(u).trim()).filter(Boolean),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
