/**
 * Followers & Following — the core of this Actor.
 *
 * For every requested account, loop over each selected relationship
 * (followers / following / verified_followers / subscriptions), stream the
 * resulting users to the dataset with cursor pagination, dedupe per
 * (source account + relationship + user), and apply the minFollowers filter.
 */

import { API_PATHS, DEFAULTS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeUser } from '../normalizers/user.js';
import type { NormalizedInput, RelationshipType, RunContext, UserRecord } from '../types.js';
import { resolveLimit } from '../types.js';
import { stripAt, uniqueStrings } from '../utils/batching.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { pushUnavailable, resolveUsernameToIdMap, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

interface Target {
    userId: string;
    username: string | null;
    inputRef: string;
}

/** Result returned to the runner for the OUTPUT summary. */
export interface NetworkResult {
    recordCounts: Record<RelationshipType, number>;
    unavailableCount: number;
    accountsResolved: number;
    spendingLimitReached: boolean;
}

function networkEndpoint(type: RelationshipType): { path: string; useCount: boolean } {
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

function passesMinFollowers(followersCount: number | null, minFollowers: number): boolean {
    if (minFollowers <= 0) return true;
    return (followersCount ?? 0) >= minFollowers;
}

async function scrapeRelationshipForUser(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    target: Target,
    relationship: RelationshipType,
    state: { pushed: number; spendingStop: boolean },
): Promise<number> {
    const { path, useCount } = networkEndpoint(relationship);
    const remaining = input.maxItems - state.pushed;
    if (remaining <= 0 || state.spendingStop) return 0;

    const maxForThisScope = resolveLimit(input.maxUsersPerAccount, remaining);
    // Per-request page size only — the cursor loop keeps going regardless, so this
    // never caps the total number of users exported. Passed through as the user set it.
    const countParam = String(Math.max(input.pageSize, 1));
    const dedupe = new DedupeSet();
    let pushedHere = 0;

    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { userId: target.userId };
            if (useCount) params.count = countParam;
            if (cursor) params.cursor = cursor;
            return client.get(path, params);
        },
        {
            maxItems: Math.min(maxForThisScope, input.maxItems - state.pushed),
            maxPages: DEFAULTS.maxPages,
        },
        async (raw) => {
            if (state.spendingStop || state.pushed >= input.maxItems) return false;
            const user = normalizeUser(raw);
            // Dedupe within this (source account + relationship) scope by user id.
            if (!user.id || !dedupe.add(user.id)) return;
            if (!passesMinFollowers(user.followersCount, input.minFollowers)) return;

            const row: UserRecord = {
                featureType: relationship,
                relationshipType: relationship,
                scrapedAt: new Date().toISOString(),
                sourceUrl: user.url,
                inputRef: target.inputRef,
                sourceUserId: target.userId,
                sourceUsername: target.username,
                ...user,
            };
            if (input.includeRaw) row.raw = raw;

            try {
                const keepGoing = await ctx.pushData(row);
                state.pushed++;
                pushedHere++;
                if (keepGoing === false) {
                    state.spendingStop = true;
                    return false;
                }
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) {
                    state.spendingStop = true;
                    return false;
                }
                throw error;
            }

            if (state.pushed >= input.maxItems) return false;
            return;
        },
    );

    return pushedHere;
}

export async function runNetwork(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<NetworkResult> {
    const usernames = uniqueStrings(input.usernames.map(stripAt));
    const directIds = uniqueStrings(input.userIds);
    const usernameMap = usernames.length ? await resolveUsernameToIdMap(client, usernames) : new Map();

    const recordCounts = {
        followers: 0,
        following: 0,
        verified_followers: 0,
        subscriptions: 0,
    } as Record<RelationshipType, number>;
    let unavailableCount = 0;

    const state = { pushed: 0, spendingStop: false };
    const targets: Target[] = [];
    for (const un of usernames) {
        const id = usernameMap.get(un.toLowerCase());
        if (id) {
            targets.push({ userId: id, username: un, inputRef: un });
        } else {
            try {
                await pushUnavailable(ctx, un, 'not_found', `User @${un} not found.`);
                unavailableCount++;
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) {
                    state.spendingStop = true;
                    break;
                }
                throw error;
            }
        }
    }
    for (const id of directIds) {
        targets.push({ userId: id, username: null, inputRef: id });
    }

    if (!targets.length || state.spendingStop) {
        return {
            recordCounts,
            unavailableCount,
            accountsResolved: targets.length,
            spendingLimitReached: state.spendingStop,
        };
    }

    outer: for (const target of targets) {
        for (const relationship of input.relationships) {
            if (state.spendingStop || state.pushed >= input.maxItems) break outer;
            try {
                const pushed = await scrapeRelationshipForUser(
                    input,
                    client,
                    ctx,
                    target,
                    relationship,
                    state,
                );
                recordCounts[relationship] += pushed;
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) {
                    state.spendingStop = true;
                    break outer;
                }
                if (error instanceof ApiClientError && error.code === 'auth') throw error;
                try {
                    await pushUnavailable(
                        ctx,
                        target.inputRef,
                        unavailableReasonFromError(error),
                        error instanceof Error ? error.message : String(error),
                        {
                            relationshipType: relationship,
                            sourceUsername: target.username,
                            sourceUserId: target.userId,
                        },
                    );
                    unavailableCount++;
                } catch (pushErr) {
                    if (pushErr instanceof SpendingLimitReachedError) {
                        state.spendingStop = true;
                        break outer;
                    }
                    throw pushErr;
                }
            }
        }
    }

    const perRel = input.relationships.map((r) => `${r}=${recordCounts[r]}`).join(', ');
    ctx.log.info(
        `Exported ${state.pushed} user(s) across ${targets.length} account(s) — ${perRel}.` +
            (state.spendingStop ? ' (spending limit reached)' : ''),
    );

    return {
        recordCounts,
        unavailableCount,
        accountsResolved: targets.length,
        spendingLimitReached: state.spendingStop,
    };
}
