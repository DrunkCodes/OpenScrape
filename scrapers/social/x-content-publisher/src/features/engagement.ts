/**
 * ENGAGEMENT: like/unlike, retweet/unretweet, bookmark/unbookmark, follow/unfollow.
 * All idempotent; retry on 429/5xx/transport.
 */

import { WRITE_PATHS } from '../config/constants.js';
import type { WriteClient } from '../clients/writeClient.js';
import type { ActionType, NormalizedInput, RunContext } from '../types.js';
import { uniqueStrings } from '../utils/batching.js';
import { resolveUserIds, runAction, type RunState } from './shared.js';

async function tweetOps(
    ctx: RunContext,
    state: RunState,
    client: WriteClient,
    tweetIds: string[],
    actionType: ActionType,
    path: string,
    endpointLabel: string,
): Promise<void> {
    for (const tweetId of uniqueStrings(tweetIds)) {
        await runAction(
            ctx,
            state,
            {
                actionType,
                inputRef: tweetId,
                targetId: tweetId,
                plannedRequest: { endpoint: endpointLabel, tweetId },
            },
            async () => {
                const raw = await client.post(path, { tweetId });
                return { targetId: tweetId, raw };
            },
        );
    }
}

async function followOps(
    ctx: RunContext,
    state: RunState,
    client: WriteClient,
    ids: string[],
    usernames: string[],
    actionType: ActionType,
    path: string,
    endpointLabel: string,
): Promise<void> {
    const tokens = uniqueStrings([...ids, ...usernames.map((u) => u.replace(/^@+/, ''))]);
    if (!tokens.length) return;
    const resolved = await resolveUserIds(client, ids, usernames);

    for (const token of tokens) {
        const isNumeric = /^\d{1,25}$/.test(token);
        const userId = isNumeric ? token : resolved.get(token) ?? null;
        const validationError = !userId ? `Skipped — could not resolve @${token} to a user id.` : null;

        await runAction(
            ctx,
            state,
            {
                actionType,
                inputRef: token,
                targetId: userId,
                plannedRequest: { endpoint: endpointLabel, userId: userId ?? `(unresolved @${token})` },
                validationError,
            },
            async () => {
                const raw = await client.post(path, { userId });
                return { targetId: userId, raw };
            },
        );
    }
}

export async function runEngagement(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    await tweetOps(ctx, state, client, input.likeTweetIds, 'like', WRITE_PATHS.like, 'like-post');
    await tweetOps(ctx, state, client, input.unlikeTweetIds, 'unlike', WRITE_PATHS.unlike, 'unlike-post');
    await tweetOps(ctx, state, client, input.retweetTweetIds, 'retweet', WRITE_PATHS.retweet, 'retweet');
    await tweetOps(ctx, state, client, input.unretweetTweetIds, 'unretweet', WRITE_PATHS.unretweet, 'delete-retweet');
    await tweetOps(ctx, state, client, input.bookmarkTweetIds, 'bookmark', WRITE_PATHS.bookmark, 'bookmark');
    await tweetOps(ctx, state, client, input.unbookmarkTweetIds, 'unbookmark', WRITE_PATHS.unbookmark, 'delete-bookmark');
    await followOps(ctx, state, client, input.followUserIds, input.followUsernames, 'follow', WRITE_PATHS.follow, 'follow');
    await followOps(ctx, state, client, input.unfollowUserIds, input.unfollowUsernames, 'unfollow', WRITE_PATHS.unfollow, 'unfollow');
}
