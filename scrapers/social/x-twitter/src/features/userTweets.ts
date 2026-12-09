/**
 * User Tweets — resolve usernames, cursor-paginate timeline endpoints.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { stripAt, uniqueStrings } from '../utils/batching.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import {
    pushUnavailable,
    resolveUsernameToIdMap,
    unavailableReasonFromError,
} from './shared.js';
import { ApiClientError } from '../utils/retry.js';

export async function runUserTweets(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const usernames = uniqueStrings(input.timelineUsernames.map(stripAt));
    const directIds = uniqueStrings(input.timelineUserIds);
    const usernameMap = usernames.length ? await resolveUsernameToIdMap(client, usernames) : new Map();

    const timelineTargets: Array<{ userId: string; inputRef: string }> = [];
    for (const un of usernames) {
        const id = usernameMap.get(un.toLowerCase());
        if (id) timelineTargets.push({ userId: id, inputRef: un });
        else await pushUnavailable(ctx, un, 'not_found', `User @${un} not found.`);
    }
    for (const id of directIds) {
        timelineTargets.push({ userId: id, inputRef: id });
    }

    if (!timelineTargets.length) return 0;

    const path = input.includeReplies ? API_PATHS.userTweetsAndReplies : API_PATHS.userTweets;
    const maxPerUser = resolveLimit(input.timelineMaxTweets, input.maxItems);
    const dedupe = new DedupeSet();
    let pushed = 0;

    for (const target of timelineTargets) {
        if (pushed >= input.maxItems) break;
        const remaining = input.maxItems - pushed;
        const userCap = Math.min(maxPerUser, remaining);

        try {
            await paginateStreamFromPayload<unknown>(
                (cursor) => {
                    const params: Record<string, string> = { userId: target.userId };
                    if (cursor) params.cursor = cursor;
                    return client.get(path, params);
                },
                { maxItems: userCap, maxPages: input.timelineMaxPages },
                async (raw) => {
                    const tweet = normalizeTweet(raw, {
                        featureType: 'user_tweets',
                        inputRef: target.inputRef,
                        includeRaw: input.includeRaw,
                    });
                    if (!tweet.id || !dedupe.add(tweet.id)) return;
                    await ctx.pushData(tweet);
                    pushed++;
                    if (pushed >= input.maxItems) return false;
                    return;
                },
            );
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                target.inputRef,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`User Tweets pushed ${pushed} record(s) for ${timelineTargets.length} user(s).`);
    return pushed;
}
