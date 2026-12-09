/**
 * Scrape By URL — auto-detect X URL type and extract matching data.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import { normalizeUser, buildUserUrl } from '../normalizers/user.js';
import type { NormalizedInput, RunContext, ScrapeExtractType } from '../types.js';
import { resolveLimit } from '../types.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { parseXUrl, type ParsedXUrl } from '../utils/urlParser.js';
import {
    extractRootTweetFromDetails,
    pushUnavailable,
    resolveUsernameToIdMap,
    unavailableReasonFromError,
} from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function effectiveType(parsed: ParsedXUrl, extractType: ScrapeExtractType): string {
    if (extractType !== 'auto') return extractType;
    return parsed.detectedPageType;
}

async function pushScrapeWrapper(
    ctx: RunContext,
    url: string,
    detectedPageType: string,
    data: Record<string, unknown>,
): Promise<void> {
    await ctx.pushData({
        featureType: 'scrape_by_url',
        scrapedAt: new Date().toISOString(),
        sourceUrl: url,
        inputRef: url,
        detectedPageType,
        data,
    });
}

async function scrapeTweetUrl(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    url: string,
    tweetId: string,
    state: { pushed: number },
): Promise<void> {
    const payload = await client.get(API_PATHS.tweetDetails, { tweetId });
    const root = extractRootTweetFromDetails(payload);
    if (!root) {
        await pushUnavailable(ctx, url, 'not_found', `Tweet ${tweetId} not found.`);
        return;
    }
    const tweet = normalizeTweet(root, {
        featureType: 'tweet_details',
        inputRef: url,
        includeRaw: false,
    });
    await pushScrapeWrapper(ctx, url, 'tweet', { ...tweet });
    state.pushed++;

    if (!input.scrapeIncludeReplies || state.pushed >= input.maxItems) return;

    const cap = resolveLimit(input.scrapeMaxItems, input.maxItems - state.pushed);
    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { tweetId, sortBy: 'Relevance' };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.tweetDetails, params);
        },
        { maxItems: cap, maxPages: input.scrapeMaxPages },
        async (raw, pageState) => {
            if (pageState.pages === 0 && pageState.count === 0) return;
            if (state.pushed >= input.maxItems) return false;
            const reply = normalizeTweet(raw, {
                featureType: 'tweet_reply',
                inputRef: url,
                includeRaw: false,
            });
            if (!reply.id) return;
            await pushScrapeWrapper(ctx, url, 'tweet', { ...reply, isReply: true });
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function scrapeProfileUrl(
    client: ApiClient,
    ctx: RunContext,
    url: string,
    username: string,
    state: { pushed: number },
): Promise<void> {
    const payload = await client.get(API_PATHS.userByUsername, { username });
    const data =
        payload && typeof payload === 'object' && 'data' in payload
            ? (payload as { data: unknown }).data
            : payload;
    if (!data || typeof data !== 'object') {
        await pushUnavailable(ctx, url, 'not_found', `User @${username} not found.`);
        return;
    }
    const user = normalizeUser(data);
    await pushScrapeWrapper(ctx, url, 'profile', { ...user, url: user.url ?? buildUserUrl(username) });
    state.pushed++;
}

async function scrapeUserTweetsUrl(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    url: string,
    username: string,
    state: { pushed: number },
): Promise<void> {
    const map = await resolveUsernameToIdMap(client, [username]);
    const userId = map.get(username.toLowerCase());
    if (!userId) {
        await pushUnavailable(ctx, url, 'not_found', `User @${username} not found.`);
        return;
    }
    const cap = resolveLimit(input.scrapeMaxItems, input.maxItems - state.pushed);
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { userId };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.userTweets, params);
        },
        { maxItems: cap, maxPages: input.scrapeMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw, {
                featureType: 'user_tweets',
                inputRef: url,
                includeRaw: false,
            });
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            await pushScrapeWrapper(ctx, url, 'user_tweets', { ...tweet });
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function scrapeListUrl(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    url: string,
    listId: string,
    state: { pushed: number },
): Promise<void> {
    const detailsPayload = await client.get(API_PATHS.listDetails, { listId });
    const detailsData =
        detailsPayload && typeof detailsPayload === 'object' && 'data' in detailsPayload
            ? (detailsPayload as { data: unknown }).data
            : detailsPayload;
    if (detailsData && typeof detailsData === 'object') {
        await pushScrapeWrapper(ctx, url, 'list', { ...(detailsData as Record<string, unknown>), listId });
        state.pushed++;
    }

    if (state.pushed >= input.maxItems) return;
    const cap = resolveLimit(input.scrapeMaxItems, input.maxItems - state.pushed);
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { listId };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.listTweets, params);
        },
        { maxItems: cap, maxPages: input.scrapeMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw, {
                featureType: 'list_tweets',
                inputRef: url,
                includeRaw: false,
            });
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            await pushScrapeWrapper(ctx, url, 'list', { ...tweet, listId });
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function scrapeCommunityUrl(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    url: string,
    communityId: string,
    state: { pushed: number },
): Promise<void> {
    const detailsPayload = await client.get(API_PATHS.communityDetails, { communityId });
    const detailsData =
        detailsPayload && typeof detailsPayload === 'object' && 'data' in detailsPayload
            ? (detailsPayload as { data: unknown }).data
            : detailsPayload;
    if (detailsData && typeof detailsData === 'object') {
        await pushScrapeWrapper(ctx, url, 'community', {
            ...(detailsData as Record<string, unknown>),
            communityId,
        });
        state.pushed++;
    }

    if (state.pushed >= input.maxItems) return;
    const cap = resolveLimit(input.scrapeMaxItems, input.maxItems - state.pushed);
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { communityId, sortBy: 'Recency' };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.communityTweets, params);
        },
        { maxItems: cap, maxPages: input.scrapeMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw, {
                featureType: 'community_tweets',
                inputRef: url,
                includeRaw: false,
            });
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            await pushScrapeWrapper(ctx, url, 'community', { ...tweet, communityId });
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function scrapeSpaceUrl(
    client: ApiClient,
    ctx: RunContext,
    url: string,
    spaceId: string,
    state: { pushed: number },
): Promise<void> {
    const payload = await client.get(API_PATHS.spaceById, { spaceId });
    const data =
        payload && typeof payload === 'object' && 'data' in payload
            ? (payload as { data: unknown }).data
            : payload;
    if (!data || typeof data !== 'object') {
        await pushUnavailable(ctx, url, 'not_found', `Space ${spaceId} not found.`);
        return;
    }
    await pushScrapeWrapper(ctx, url, 'space', { ...(data as Record<string, unknown>), id: spaceId });
    state.pushed++;
}

async function scrapeSearchUrl(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    url: string,
    query: string,
    state: { pushed: number },
): Promise<void> {
    const cap = resolveLimit(input.scrapeMaxItems, input.maxItems - state.pushed);
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { query, type: 'Latest' };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.search, params);
        },
        { maxItems: cap, maxPages: input.scrapeMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw, {
                featureType: 'search',
                inputRef: url,
                query,
                includeRaw: false,
            });
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            await pushScrapeWrapper(ctx, url, 'search', { ...tweet, query });
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function scrapeOneUrl(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    url: string,
    state: { pushed: number },
): Promise<void> {
    const parsed = parseXUrl(url);
    const type = effectiveType(parsed, input.scrapeExtractType);

    switch (type) {
        case 'tweet':
            if (!parsed.tweetId) {
                await pushUnavailable(ctx, url, 'invalid', 'Could not extract tweet id from URL.');
                return;
            }
            await scrapeTweetUrl(input, client, ctx, url, parsed.tweetId, state);
            return;
        case 'profile':
            if (!parsed.username) {
                await pushUnavailable(ctx, url, 'invalid', 'Could not extract username from URL.');
                return;
            }
            await scrapeProfileUrl(client, ctx, url, parsed.username, state);
            return;
        case 'user_tweets':
            if (!parsed.username) {
                await pushUnavailable(ctx, url, 'invalid', 'Could not extract username from URL.');
                return;
            }
            await scrapeUserTweetsUrl(input, client, ctx, url, parsed.username, state);
            return;
        case 'list':
            if (!parsed.listId) {
                await pushUnavailable(ctx, url, 'invalid', 'Could not extract list id from URL.');
                return;
            }
            await scrapeListUrl(input, client, ctx, url, parsed.listId, state);
            return;
        case 'community':
            if (!parsed.communityId) {
                await pushUnavailable(ctx, url, 'invalid', 'Could not extract community id from URL.');
                return;
            }
            await scrapeCommunityUrl(input, client, ctx, url, parsed.communityId, state);
            return;
        case 'space':
            if (!parsed.spaceId) {
                await pushUnavailable(ctx, url, 'invalid', 'Could not extract space id from URL.');
                return;
            }
            await scrapeSpaceUrl(client, ctx, url, parsed.spaceId, state);
            return;
        case 'search':
            if (!parsed.searchQuery) {
                await pushUnavailable(ctx, url, 'invalid', 'Could not extract search query from URL.');
                return;
            }
            await scrapeSearchUrl(input, client, ctx, url, parsed.searchQuery, state);
            return;
        default:
            await pushScrapeWrapper(ctx, url, 'unknown', {
                reason: 'unsupported_or_unknown_url',
                message: `Unsupported URL type for: ${url}`,
            });
            state.pushed++;
    }
}

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const urls = input.scrapeUrls;
    if (!urls.length) return 0;

    const state = { pushed: 0 };

    for (const url of urls) {
        if (state.pushed >= input.maxItems) break;
        try {
            await scrapeOneUrl(input, client, ctx, url, state);
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                url,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`Scrape By URL pushed ${state.pushed} record(s) for ${urls.length} URL(s).`);
    return state.pushed;
}
