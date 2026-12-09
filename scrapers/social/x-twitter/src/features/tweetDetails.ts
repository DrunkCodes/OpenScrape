/**
 * Tweet Details — single conversation or bulk details-by-ids.
 */

import { API_PATHS, BATCH } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { flattenDetailsByIds, extractTweetId } from '../normalizers/tweet.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { chunkArray, joinCsv } from '../utils/batching.js';
import { DedupeSet } from '../utils/dedupe.js';
import { normalizePaginationPayload } from '../utils/pagination.js';
import {
    extractInitialRepliesFromDetails,
    extractRootTweetFromDetails,
    pushTweetRecord,
    pushUnavailable,
    unavailableReasonFromError,
} from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function parentTweetIdFromRaw(raw: Record<string, unknown>): string | null {
    const replyTo = raw.replyTo ?? raw.inReplyTo;
    if (replyTo && typeof replyTo === 'object') {
        const id = (replyTo as Record<string, unknown>).tweetId ?? (replyTo as Record<string, unknown>).id;
        if (id) return String(id);
    }
    const legacy = raw.in_reply_to_status_id ?? raw.inReplyToStatusId;
    return legacy ? String(legacy) : null;
}

async function pushReply(
    ctx: RunContext,
    input: NormalizedInput,
    raw: Record<string, unknown>,
    tweetId: string,
    rootId: string,
    dedupe: DedupeSet,
    state: { pushed: number },
): Promise<boolean> {
    const id = extractTweetId(raw);
    if (!id || !dedupe.add(id)) return true;
    await pushTweetRecord(ctx, raw, {
        featureType: 'tweet_reply',
        inputRef: tweetId,
        includeRaw: input.includeRaw,
        parentTweetId: parentTweetIdFromRaw(raw) ?? rootId,
        rootTweetId: rootId,
        depth: 1,
    });
    state.pushed++;
    return state.pushed < input.maxItems;
}

async function scrapeTweetWithReplies(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    tweetId: string,
    dedupe: DedupeSet,
    state: { pushed: number },
): Promise<void> {
    const repliesCap = resolveLimit(input.repliesMaxPerTweet, input.maxItems - state.pushed);
    let repliesPushed = 0;
    let rootId = tweetId;
    let cursor: string | undefined;
    let pages = 0;
    const maxPages = input.searchMaxPages;

    while (pages < maxPages && state.pushed < input.maxItems && repliesPushed < repliesCap) {
        const params: Record<string, string> = {
            tweetId,
            sortBy: input.repliesSort,
        };
        if (cursor) params.cursor = cursor;

        let payload: unknown;
        try {
            payload = await client.get(API_PATHS.tweetDetails, params);
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                tweetId,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
            return;
        }

        if (pages === 0) {
            const root = extractRootTweetFromDetails(payload);
            if (root) {
                const rid = extractTweetId(root);
                if (rid) rootId = rid;
                if (rid && dedupe.add(rid)) {
                    await pushTweetRecord(ctx, root, {
                        featureType: 'tweet_details',
                        inputRef: tweetId,
                        includeRaw: input.includeRaw,
                    });
                    state.pushed++;
                }
            } else {
                await pushUnavailable(ctx, tweetId, 'not_found', `Tweet ${tweetId} not found or deleted.`);
                return;
            }

            for (const reply of extractInitialRepliesFromDetails(payload)) {
                if (repliesPushed >= repliesCap || state.pushed >= input.maxItems) break;
                const ok = await pushReply(ctx, input, reply, tweetId, rootId, dedupe, state);
                if (!ok) return;
                repliesPushed++;
            }
        } else {
            const page = normalizePaginationPayload(payload);
            for (const raw of page.data) {
                if (repliesPushed >= repliesCap || state.pushed >= input.maxItems) break;
                if (!raw || typeof raw !== 'object') continue;
                const ok = await pushReply(
                    ctx,
                    input,
                    raw as Record<string, unknown>,
                    tweetId,
                    rootId,
                    dedupe,
                    state,
                );
                if (!ok) return;
                repliesPushed++;
            }
        }

        cursor = pageCursor(payload);
        pages++;
        if (!cursor) break;
    }
}

function pageCursor(payload: unknown): string | undefined {
    const page = normalizePaginationPayload(payload);
    const c = page.pagination?.nextCursor;
    return c && c !== '' ? c : undefined;
}

async function scrapeBulkMetrics(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    tweetIds: string[],
    dedupe: DedupeSet,
    state: { pushed: number },
): Promise<void> {
    const chunkSize = Math.min(BATCH.tweetDetailsByIdsMax, BATCH.tweetDetailsByIds);
    for (const chunk of chunkArray(tweetIds, chunkSize)) {
        if (state.pushed >= input.maxItems) break;
        try {
            const payload = await client.get(API_PATHS.tweetDetailsByIds, { ids: joinCsv(chunk) });
            const tweets = flattenDetailsByIds(payload);
            const found = new Set<string>();
            for (const raw of tweets) {
                const id = extractTweetId(raw);
                if (!id || !dedupe.add(id)) continue;
                found.add(id);
                await pushTweetRecord(ctx, raw, {
                    featureType: 'tweet_details',
                    inputRef: id,
                    includeRaw: input.includeRaw,
                });
                state.pushed++;
                if (state.pushed >= input.maxItems) break;
            }
            for (const id of chunk) {
                if (!found.has(id)) {
                    await pushUnavailable(ctx, id, 'not_found', `Tweet ${id} not found or deleted.`);
                }
            }
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                chunk.join(','),
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }
}

async function scrapeTweetDetailsOnly(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    tweetId: string,
    dedupe: DedupeSet,
    state: { pushed: number },
): Promise<void> {
    try {
        const payload = await client.get(API_PATHS.tweetDetails, { tweetId });
        const root = extractRootTweetFromDetails(payload);
        const tweets = root ? [root] : flattenDetailsByIds(payload);
        if (!tweets.length) {
            await pushUnavailable(ctx, tweetId, 'not_found', `Tweet ${tweetId} not found or deleted.`);
            return;
        }
        for (const raw of tweets) {
            const id = extractTweetId(raw);
            if (!id || !dedupe.add(id)) continue;
            await pushTweetRecord(ctx, raw, {
                featureType: 'tweet_details',
                inputRef: tweetId,
                includeRaw: input.includeRaw,
            });
            state.pushed++;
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

export async function runTweetDetails(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const tweetIds = [...input.tweetIds];
    if (!tweetIds.length) return 0;

    const dedupe = new DedupeSet();
    const state = { pushed: 0 };
    const useBulk = input.bulkMetricsOnly || !input.includeConversationReplies;
    const useReplies = input.includeConversationReplies && !input.bulkMetricsOnly;

    if (useBulk && tweetIds.length > 1) {
        await scrapeBulkMetrics(input, client, ctx, tweetIds, dedupe, state);
    } else {
        for (const tweetId of tweetIds) {
            if (state.pushed >= input.maxItems) break;
            if (useReplies) {
                await scrapeTweetWithReplies(input, client, ctx, tweetId, dedupe, state);
            } else if (input.bulkMetricsOnly) {
                await scrapeBulkMetrics(input, client, ctx, [tweetId], dedupe, state);
            } else {
                await scrapeTweetDetailsOnly(input, client, ctx, tweetId, dedupe, state);
            }
        }
    }

    ctx.log.info(`Tweet Details pushed ${state.pushed} record(s) for ${tweetIds.length} tweet id(s).`);
    return state.pushed;
}
