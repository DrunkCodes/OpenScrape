/**
 * Engagers — retweeters and quote tweets for source tweets.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import { normalizeUser } from '../normalizers/user.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { pushUnavailable, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

async function scrapeRetweeters(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    tweetId: string,
    maxItems: number,
    state: { pushed: number },
): Promise<void> {
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { tweetId };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.tweetRetweets, params);
        },
        { maxItems, maxPages: input.engagersMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const user = normalizeUser(raw);
            if (!user.id || !dedupe.add(`${tweetId}:${user.id}`)) return;
            const row: Record<string, unknown> = {
                featureType: 'retweeters',
                scrapedAt: new Date().toISOString(),
                sourceUrl: user.url,
                inputRef: tweetId,
                retweetedTweetId: tweetId,
                ...user,
            };
            if (input.includeRaw) row.raw = raw;
            await ctx.pushData(row);
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function scrapeQuotes(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    tweetId: string,
    maxItems: number,
    state: { pushed: number },
): Promise<void> {
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { tweetId };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.tweetQuotes, params);
        },
        { maxItems, maxPages: input.engagersMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw, {
                featureType: 'quotes',
                inputRef: tweetId,
                includeRaw: input.includeRaw,
            });
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            const row: Record<string, unknown> = {
                ...tweet,
                quotedTweetId: tweet.quotedTweetId ?? tweetId,
            };
            await ctx.pushData(row);
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

export async function runEngagers(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const tweetIds = input.engagerTweetIds;
    if (!tweetIds.length) return 0;

    const maxPerTweet = resolveLimit(input.engagersMaxPerTweet, input.maxItems);
    const wantRetweeters = input.engagerType === 'retweeters' || input.engagerType === 'both';
    const wantQuotes = input.engagerType === 'quotes' || input.engagerType === 'both';
    const state = { pushed: 0 };

    for (const tweetId of tweetIds) {
        if (state.pushed >= input.maxItems) break;
        const remaining = input.maxItems - state.pushed;
        const cap = Math.min(maxPerTweet, remaining);

        try {
            if (wantRetweeters) {
                await scrapeRetweeters(input, client, ctx, tweetId, cap, state);
            }
            if (wantQuotes && state.pushed < input.maxItems) {
                const quoteCap = Math.min(maxPerTweet, input.maxItems - state.pushed);
                await scrapeQuotes(input, client, ctx, tweetId, quoteCap, state);
            }
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                tweetId,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`Engagers pushed ${state.pushed} record(s) for ${tweetIds.length} tweet(s).`);
    return state.pushed;
}
