/**
 * Communities — details, tweets, members, search discovery.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import { normalizeUser } from '../normalizers/user.js';
import type { CommunityScrapeType, NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { uniqueStrings } from '../utils/batching.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { pushUnavailable, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).trim();
    return s || null;
}

function num(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function communitySourceUrl(communityId: string): string {
    return `https://x.com/i/communities/${communityId}`;
}

async function pushCommunityDetails(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    communityId: string,
    state: { pushed: number },
): Promise<void> {
    const payload = await client.get(API_PATHS.communityDetails, { communityId });
    const data =
        payload && typeof payload === 'object' && 'data' in payload
            ? (payload as { data: unknown }).data
            : payload;
    const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};

    const record: Record<string, unknown> = {
        featureType: 'community_details',
        scrapedAt: new Date().toISOString(),
        sourceUrl: communitySourceUrl(communityId),
        inputRef: communityId,
        communityId,
        id: str(row.id) ?? communityId,
        name: str(row.name) ?? str(row.title),
        description: str(row.description),
        memberCount: num(row.memberCount) ?? num(row.member_count),
        topic: str(row.topic),
        isNsfw: row.isNsfw === true || row.is_nsfw === true,
    };
    if (input.includeRaw) record.raw = payload;
    await ctx.pushData(record);
    state.pushed++;
}

async function paginateCommunityTweets(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    communityId: string,
    maxItems: number,
    state: { pushed: number },
): Promise<void> {
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = {
                communityId,
                sortBy: input.communitySortBy,
            };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.communityTweets, params);
        },
        { maxItems, maxPages: input.communityMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw, {
                featureType: 'community_tweets',
                inputRef: communityId,
                includeRaw: input.includeRaw,
            });
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            const row: Record<string, unknown> = { ...tweet, communityId };
            await ctx.pushData(row);
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function paginateCommunityMembers(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    communityId: string,
    maxItems: number,
    state: { pushed: number },
): Promise<void> {
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { communityId };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.communityMembers, params);
        },
        { maxItems, maxPages: input.communityMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const user = normalizeUser(raw);
            if (!user.id || !dedupe.add(`${communityId}:${user.id}`)) return;
            const row: Record<string, unknown> = {
                featureType: 'community_members',
                scrapedAt: new Date().toISOString(),
                sourceUrl: user.url,
                inputRef: communityId,
                communityId,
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

async function scrapeCommunitySearch(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    query: string,
    state: { pushed: number },
): Promise<void> {
    const payload = await client.get(API_PATHS.communitySearch, { query });
    const list = (payload as { data?: unknown[] })?.data ?? [];
    const dedupe = new DedupeSet();

    for (const raw of list) {
        if (state.pushed >= input.maxItems) break;
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        const communityId = str(row.id);
        if (!communityId || !dedupe.add(communityId)) continue;

        const record: Record<string, unknown> = {
            featureType: 'community_search',
            scrapedAt: new Date().toISOString(),
            sourceUrl: communitySourceUrl(communityId),
            inputRef: query,
            query,
            communityId,
            id: communityId,
            name: str(row.name) ?? str(row.title),
            description: str(row.description),
            memberCount: num(row.memberCount) ?? num(row.member_count),
            topic: str(row.topic),
        };
        if (input.includeRaw) record.raw = raw;
        await ctx.pushData(record);
        state.pushed++;
    }
}

async function scrapeCommunityById(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    communityId: string,
    types: CommunityScrapeType[],
    state: { pushed: number },
): Promise<void> {
    if (types.includes('details')) {
        await pushCommunityDetails(input, client, ctx, communityId, state);
    }
    if (types.includes('tweets') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.communityMaxTweets, input.maxItems - state.pushed);
        await paginateCommunityTweets(input, client, ctx, communityId, cap, state);
    }
    if (types.includes('members') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.communityMaxMembers, input.maxItems - state.pushed);
        await paginateCommunityMembers(input, client, ctx, communityId, cap, state);
    }
}

export async function runCommunities(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const communityIds = uniqueStrings(input.communityIds);
    const types = input.communityScrapeType;
    const state = { pushed: 0 };

    if (types.includes('search')) {
        for (const query of input.communitySearchQueries) {
            if (state.pushed >= input.maxItems) break;
            try {
                await scrapeCommunitySearch(input, client, ctx, query, state);
            } catch (error) {
                if (error instanceof ApiClientError && error.code === 'auth') throw error;
                await pushUnavailable(
                    ctx,
                    query,
                    unavailableReasonFromError(error),
                    error instanceof Error ? error.message : String(error),
                );
            }
        }
    }

    for (const communityId of communityIds) {
        if (state.pushed >= input.maxItems) break;
        const idTypes = types.filter((t) => t !== 'search');
        if (!idTypes.length) continue;
        try {
            await scrapeCommunityById(input, client, ctx, communityId, idTypes, state);
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                communityId,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(
        `Communities pushed ${state.pushed} record(s) for ${communityIds.length} id(s) and ${input.communitySearchQueries.length} search query/queries.`,
    );
    return state.pushed;
}
