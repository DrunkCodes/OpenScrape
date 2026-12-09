/**
 * Friendship — check follow relationship between subject and target users.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import type { FriendshipPairInput, NormalizedInput, RunContext } from '../types.js';
import { stripAt, uniqueStrings } from '../utils/batching.js';
import { pushUnavailable, resolveUsernameToIdMap, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function isNumericId(value: string): boolean {
    return /^\d+$/.test(value.trim());
}

function collectUsernames(pairs: FriendshipPairInput[]): string[] {
    const names: string[] = [];
    for (const pair of pairs) {
        if (pair.subject && !pair.subjectId && !isNumericId(pair.subject)) {
            names.push(stripAt(pair.subject));
        }
        if (pair.target && !pair.targetId && !isNumericId(pair.target)) {
            names.push(stripAt(pair.target));
        }
    }
    return uniqueStrings(names);
}

function resolveRef(
    pair: FriendshipPairInput,
    field: 'subject' | 'target',
    idField: 'subjectId' | 'targetId',
    usernameMap: Map<string, string>,
): { id: string | null; username: string | null } {
    const explicitId = pair[idField]?.trim();
    if (explicitId) {
        const username = pair[field]?.trim() ? stripAt(pair[field]!) : null;
        return { id: explicitId, username };
    }
    const raw = pair[field]?.trim();
    if (!raw) return { id: null, username: null };
    if (isNumericId(raw)) return { id: raw, username: null };
    const username = stripAt(raw);
    const id = usernameMap.get(username.toLowerCase()) ?? null;
    return { id, username };
}

function boolField(data: Record<string, unknown>, ...keys: string[]): boolean | null {
    for (const key of keys) {
        const v = data[key];
        if (typeof v === 'boolean') return v;
    }
    return null;
}

export async function runFriendship(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const pairs = input.friendshipPairs;
    if (!pairs.length) return 0;

    const usernameMap = await resolveUsernameToIdMap(client, collectUsernames(pairs));
    let pushed = 0;

    for (const pair of pairs) {
        if (pushed >= input.maxItems) break;

        const subject = resolveRef(pair, 'subject', 'subjectId', usernameMap);
        const target = resolveRef(pair, 'target', 'targetId', usernameMap);
        const inputRef = `${subject.username ?? subject.id ?? '?'}:${target.username ?? target.id ?? '?'}`;

        if (!subject.id) {
            await pushUnavailable(
                ctx,
                inputRef,
                'not_found',
                `Subject user not found: ${pair.subject ?? pair.subjectId ?? 'unknown'}.`,
            );
            continue;
        }
        if (!target.id) {
            await pushUnavailable(
                ctx,
                inputRef,
                'not_found',
                `Target user not found: ${pair.target ?? pair.targetId ?? 'unknown'}.`,
            );
            continue;
        }

        try {
            const payload = await client.get(API_PATHS.userFriendship, {
                subjectId: subject.id,
                targetId: target.id,
            });
            const data =
                payload && typeof payload === 'object' && 'data' in payload
                    ? ((payload as { data: unknown }).data as Record<string, unknown>)
                    : (payload as Record<string, unknown>);

            const row: Record<string, unknown> = {
                featureType: 'friendship',
                scrapedAt: new Date().toISOString(),
                sourceUrl: null,
                inputRef,
                subjectId: subject.id,
                subjectUsername: subject.username ?? data?.subjectUsername ?? data?.subject_username ?? null,
                targetId: target.id,
                targetUsername: target.username ?? data?.targetUsername ?? data?.target_username ?? null,
                follows: boolField(data ?? {}, 'follows', 'following', 'subjectFollowsTarget'),
                followedBy: boolField(data ?? {}, 'followedBy', 'followed_by', 'targetFollowsSubject'),
                isMutual:
                    boolField(data ?? {}, 'isMutual', 'is_mutual') ??
                    (boolField(data ?? {}, 'follows', 'following') === true &&
                    boolField(data ?? {}, 'followedBy', 'followed_by') === true
                        ? true
                        : null),
            };
            if (input.includeRaw) row.raw = payload;
            await ctx.pushData(row);
            pushed++;
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                inputRef,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`Friendship pushed ${pushed} record(s) for ${pairs.length} pair(s).`);
    return pushed;
}
