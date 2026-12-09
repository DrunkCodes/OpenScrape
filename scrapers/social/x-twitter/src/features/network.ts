/**
 * Network — followers, following, verified followers, subscriptions.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeUser } from '../normalizers/user.js';
import type { NetworkType, NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { stripAt, uniqueStrings } from '../utils/batching.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { pushUnavailable, resolveUsernameToIdMap, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function networkEndpoint(type: NetworkType): { path: string; useCount: boolean } {
    switch (type) {
        case 'followers':
            return { path: API_PATHS.userFollowersList, useCount: true };
        case 'following':
            return { path: API_PATHS.userFollowingList, useCount: true };
        case 'verified_followers':
            return { path: API_PATHS.userVerifiedFollowers, useCount: false };
        case 'subscriptions':
            return { path: API_PATHS.userSubscriptions, useCount: false };
    }
}

function passesNetworkFilter(followersCount: number | null, minFollowers: number): boolean {
    if (minFollowers <= 0) return true;
    return (followersCount ?? 0) >= minFollowers;
}

async function scrapeNetworkForUser(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    target: { userId: string; username: string | null; inputRef: string },
    state: { pushed: number },
): Promise<void> {
    const { path, useCount } = networkEndpoint(input.networkType);
    const maxPerSource = resolveLimit(input.networkMaxUsers, input.maxItems - state.pushed);
    const dedupe = new DedupeSet();
    const countParam = String(Math.min(Math.max(input.networkPageSize, 1), 100));

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { userId: target.userId };
            if (useCount) params.count = countParam;
            if (cursor) params.cursor = cursor;
            return client.get(path, params);
        },
        {
            maxItems: Math.min(maxPerSource, input.maxItems - state.pushed),
            maxPages: input.networkMaxPages,
        },
        async (raw) => {
            if (state.pushed >= input.maxItems) return false;
            const user = normalizeUser(raw);
            if (!user.id || !dedupe.add(`${target.userId}:${user.id}`)) return;
            if (!passesNetworkFilter(user.followersCount, input.networkMinFollowers)) return;

            const row: Record<string, unknown> = {
                featureType: input.networkType,
                scrapedAt: new Date().toISOString(),
                sourceUrl: user.url,
                inputRef: target.inputRef,
                sourceUserId: target.userId,
                sourceUsername: target.username,
                relationshipType: input.networkType,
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

export async function runNetwork(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const usernames = uniqueStrings(input.networkUsernames.map(stripAt));
    const directIds = uniqueStrings(input.networkUserIds);
    const usernameMap = usernames.length ? await resolveUsernameToIdMap(client, usernames) : new Map();

    const targets: Array<{ userId: string; username: string | null; inputRef: string }> = [];
    for (const un of usernames) {
        const id = usernameMap.get(un.toLowerCase());
        if (id) targets.push({ userId: id, username: un, inputRef: un });
        else await pushUnavailable(ctx, un, 'not_found', `User @${un} not found.`);
    }
    for (const id of directIds) {
        targets.push({ userId: id, username: null, inputRef: id });
    }

    if (!targets.length) return 0;

    const state = { pushed: 0 };

    for (const target of targets) {
        if (state.pushed >= input.maxItems) break;
        try {
            await scrapeNetworkForUser(input, client, ctx, target, state);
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

    ctx.log.info(
        `Network (${input.networkType}) pushed ${state.pushed} record(s) for ${targets.length} user(s).`,
    );
    return state.pushed;
}
