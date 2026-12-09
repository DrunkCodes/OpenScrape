/**
 * Lists — details, tweets, members, followers.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import { normalizeUser } from '../normalizers/user.js';
import type { ListScrapeType, NormalizedInput, RunContext } from '../types.js';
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

function listSourceUrl(listId: string): string {
    return `https://x.com/i/lists/${listId}`;
}

async function pushListDetails(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    listId: string,
    state: { pushed: number },
): Promise<void> {
    const payload = await client.get(API_PATHS.listDetails, { listId });
    const data =
        payload && typeof payload === 'object' && 'data' in payload
            ? (payload as { data: unknown }).data
            : payload;
    const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};

    const record: Record<string, unknown> = {
        featureType: 'list_details',
        scrapedAt: new Date().toISOString(),
        sourceUrl: listSourceUrl(listId),
        inputRef: listId,
        listId,
        id: str(row.id) ?? listId,
        name: str(row.name) ?? str(row.title),
        description: str(row.description),
        memberCount: num(row.memberCount) ?? num(row.member_count),
        mode: str(row.mode),
        isPrivate: row.isPrivate === true || row.is_private === true,
    };
    if (input.includeRaw) record.raw = payload;
    await ctx.pushData(record);
    state.pushed++;
}

async function paginateListUsers(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    listId: string,
    path: string,
    featureType: 'list_members' | 'list_followers',
    maxItems: number,
    state: { pushed: number },
): Promise<void> {
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { listId };
            if (cursor) params.cursor = cursor;
            return client.get(path, params);
        },
        { maxItems, maxPages: input.listMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const user = normalizeUser(raw);
            if (!user.id || !dedupe.add(`${listId}:${user.id}`)) return;
            const row: Record<string, unknown> = {
                featureType,
                scrapedAt: new Date().toISOString(),
                sourceUrl: user.url,
                inputRef: listId,
                listId,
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

async function paginateListTweets(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    listId: string,
    maxItems: number,
    state: { pushed: number },
): Promise<void> {
    const dedupe = new DedupeSet();

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { listId };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.listTweets, params);
        },
        { maxItems, maxPages: input.listMaxPages },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw, {
                featureType: 'list_tweets',
                inputRef: listId,
                includeRaw: input.includeRaw,
            });
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            const row: Record<string, unknown> = { ...tweet, listId };
            await ctx.pushData(row);
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );
}

async function scrapeList(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    listId: string,
    types: ListScrapeType[],
    state: { pushed: number },
): Promise<void> {
    if (types.includes('details')) {
        await pushListDetails(input, client, ctx, listId, state);
    }
    if (types.includes('tweets') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.listMaxTweets, input.maxItems - state.pushed);
        await paginateListTweets(input, client, ctx, listId, cap, state);
    }
    if (types.includes('members') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.listMaxMembers, input.maxItems - state.pushed);
        await paginateListUsers(
            input,
            client,
            ctx,
            listId,
            API_PATHS.listMembers,
            'list_members',
            cap,
            state,
        );
    }
    if (types.includes('followers') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.listMaxMembers, input.maxItems - state.pushed);
        await paginateListUsers(
            input,
            client,
            ctx,
            listId,
            API_PATHS.listFollowers,
            'list_followers',
            cap,
            state,
        );
    }
}

export async function runLists(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const listIds = uniqueStrings(input.listIds);
    if (!listIds.length) return 0;

    const state = { pushed: 0 };
    const types = input.listScrapeType;

    for (const listId of listIds) {
        if (state.pushed >= input.maxItems) break;
        try {
            await scrapeList(input, client, ctx, listId, types, state);
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            const reason = unavailableReasonFromError(error);
            await pushUnavailable(
                ctx,
                listId,
                reason,
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`Lists pushed ${state.pushed} record(s) for ${listIds.length} list(s).`);
    return state.pushed;
}
