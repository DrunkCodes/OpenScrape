/**
 * READ mode — for each target list, collect any combination of details,
 * tweets, members, and followers. Everything is cursor-streamed (memory-light)
 * and de-duplicated within the run. Unreachable/private/deleted lists produce
 * an `unavailable` row instead of crashing the run.
 */

import { API_PATHS } from '../config/constants.js';
import type { ReadClient } from '../clients/readClient.js';
import { normalizeList, unwrapListPayload } from '../normalizers/list.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import { normalizeUser } from '../normalizers/user.js';
import type { ListScrapeType, NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { DedupeSet } from '../utils/dedupe.js';
import { passesTweetFilters } from '../utils/filters.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import type { PaginateState } from '../utils/streamPagination.js';
import { listSourceUrl } from '../utils/urlParser.js';
import { BudgetExceededError } from '../utils/budget.js';
import { pushUnavailable, unavailableReasonFromError } from './shared.js';

interface ReadState {
    pushed: number;
}

/**
 * Warn (never fail) when the page safety valve truncated results — so a low
 * `maxPagesPerList` never silently hides data the user asked for.
 */
function warnIfPageCapped(
    ctx: RunContext,
    result: PaginateState,
    listId: string,
    label: string,
): void {
    if (!result.hitPageCap) return;
    ctx.log.warning(
        `List ${listId} [${label}]: stopped at the page cap (maxPagesPerList=${ctx.input.maxPagesPerList}, ${result.pages} pages) with more available upstream. ` +
            `Increase "maxPagesPerList" to collect more (each extra page is one more upstream request).`,
    );
}

async function pushListDetails(
    input: NormalizedInput,
    client: ReadClient,
    ctx: RunContext,
    listId: string,
    state: ReadState,
): Promise<void> {
    const payload = await client.get(API_PATHS.listDetails, { listId });
    const list = normalizeList(unwrapListPayload(payload), listId);

    const record: Record<string, unknown> = {
        featureType: 'list_details',
        scrapedAt: new Date().toISOString(),
        sourceUrl: listSourceUrl(listId),
        inputRef: listId,
        listId,
        ...list,
    };
    if (input.includeRaw) record.raw = payload;
    await ctx.pushData(record);
    state.pushed++;
}

async function paginateListTweets(
    input: NormalizedInput,
    client: ReadClient,
    ctx: RunContext,
    listId: string,
    maxItems: number,
    state: ReadState,
): Promise<void> {
    const dedupe = new DedupeSet();

    const result = await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { listId };
            if (cursor) params.cursor = cursor;
            return client.get(API_PATHS.listTweets, params);
        },
        { maxItems, maxPages: input.maxPagesPerList },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const tweet = normalizeTweet(raw);
            if (!tweet.id || !dedupe.add(tweet.id)) return;
            if (!passesTweetFilters(tweet, input.filters)) return;

            const author = tweet.author;
            const firstVideo = tweet.media.find((m) => m.type && m.type !== 'photo');
            const row: Record<string, unknown> = {
                featureType: 'list_tweets',
                scrapedAt: new Date().toISOString(),
                sourceUrl: tweet.url,
                inputRef: listId,
                listId,
                ...tweet,
                // Flattened author fields — easier to consume in a spreadsheet,
                // database, or LLM pipeline without walking the nested object.
                authorId: author?.id ?? null,
                authorName: author?.displayName ?? null,
                authorFollowersCount: author?.followersCount ?? null,
                authorVerified: author ? author.verified === true || author.isBlueVerified === true : null,
                authorProfileUrl: author?.url ?? null,
                // Flattened retweet / quote / reply context. On list timelines most
                // rows are retweets, so exposing the original author + text up front
                // makes the dataset far more useful without walking nested objects.
                retweetedAuthorUsername: tweet.retweetedTweet?.authorUsername ?? null,
                retweetedText: tweet.retweetedTweet?.text ?? null,
                quotedAuthorUsername: tweet.quotedTweet?.authorUsername ?? null,
                quotedText: tweet.quotedTweet?.text ?? null,
                // Flattened card (link preview) fields.
                cardTitle: tweet.card?.title ?? null,
                cardDescription: tweet.card?.description ?? null,
                cardDomain: tweet.card?.domain ?? null,
                // Convenience roll-ups derived from the entity arrays.
                engagementTotal:
                    (tweet.likeCount ?? 0) +
                    (tweet.retweetCount ?? 0) +
                    (tweet.replyCount ?? 0) +
                    (tweet.quoteCount ?? 0),
                hashtagCount: tweet.hashtags.length,
                mentionCount: tweet.mentions.length,
                mediaCount: tweet.media.length,
                mediaType: tweet.media[0]?.type ?? null,
                videoUrl: firstVideo?.url ?? null,
                linkCount: tweet.urls.length,
                hasMedia: tweet.media.length > 0,
                hasLinks: tweet.urls.length > 0,
            };
            if (input.includeRaw) row.raw = raw;
            await ctx.pushData(row);
            state.pushed++;
            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );

    warnIfPageCapped(ctx, result, listId, 'tweets');
}

async function paginateListUsers(
    input: NormalizedInput,
    client: ReadClient,
    ctx: RunContext,
    listId: string,
    path: string,
    featureType: 'list_members' | 'list_followers',
    maxItems: number,
    state: ReadState,
): Promise<void> {
    const dedupe = new DedupeSet();

    const result = await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { listId };
            if (cursor) params.cursor = cursor;
            return client.get(path, params);
        },
        { maxItems, maxPages: input.maxPagesPerList },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const user = normalizeUser(raw);
            if (!user.id || !dedupe.add(user.id)) return;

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

    warnIfPageCapped(ctx, result, listId, featureType === 'list_members' ? 'members' : 'followers');
}

async function scrapeList(
    input: NormalizedInput,
    client: ReadClient,
    ctx: RunContext,
    listId: string,
    types: ListScrapeType[],
    state: ReadState,
): Promise<void> {
    if (types.includes('details') && state.pushed < input.maxItems) {
        await pushListDetails(input, client, ctx, listId, state);
    }
    if (types.includes('tweets') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.maxTweetsPerList, input.maxItems - state.pushed);
        await paginateListTweets(input, client, ctx, listId, cap, state);
    }
    if (types.includes('members') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.maxMembersPerList, input.maxItems - state.pushed);
        await paginateListUsers(input, client, ctx, listId, API_PATHS.listMembers, 'list_members', cap, state);
    }
    if (types.includes('followers') && state.pushed < input.maxItems) {
        const cap = resolveLimit(input.maxFollowersPerList, input.maxItems - state.pushed);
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

export async function runRead(
    input: NormalizedInput,
    client: ReadClient,
    ctx: RunContext,
): Promise<void> {
    const listIds = input.listIds;
    if (!listIds.length) return;

    const state: ReadState = { pushed: 0 };
    const types = input.listScrapeType;

    ctx.log.info(`Reading ${listIds.length} list(s): [${types.join(', ')}]`);

    for (const listId of listIds) {
        if (state.pushed >= input.maxItems) {
            ctx.log.info(`Reached global maxItems (${input.maxItems}); stopping reads.`);
            break;
        }
        try {
            await scrapeList(input, client, ctx, listId, types, state);
        } catch (error) {
            if (error instanceof BudgetExceededError) {
                ctx.log.warning(
                    `Reached the upstream request budget (${error.limit}) while reading list ${listId}; ` +
                        `stopping further reads. Data collected so far is kept.`,
                );
                break;
            }
            const reason = unavailableReasonFromError(error);
            const message = error instanceof Error ? error.message : String(error);
            await pushUnavailable(ctx, listId, listId, reason, message);
        }
    }

    ctx.log.info(`Read mode pushed ${state.pushed} record(s).`);
}
