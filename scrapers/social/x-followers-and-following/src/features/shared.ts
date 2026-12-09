/**
 * Shared helpers: username resolution, unavailable rows, error mapping.
 */

import { API_PATHS, BATCH } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import type { RelationshipType, RunContext, UnavailableReason } from '../types.js';
import { chunkArray, joinCsv, uniqueStrings } from '../utils/batching.js';
import { ApiClientError } from '../utils/retry.js';

export async function pushUnavailable(
    ctx: RunContext,
    inputRef: string,
    reason: UnavailableReason,
    message: string | null,
    context?: { relationshipType?: RelationshipType | null; sourceUsername?: string | null; sourceUserId?: string | null },
): Promise<void> {
    await ctx.pushData({
        featureType: 'unavailable',
        scrapedAt: new Date().toISOString(),
        sourceUrl: null,
        inputRef,
        status: 'unavailable',
        reason,
        message,
        relationshipType: context?.relationshipType ?? null,
        sourceUsername: context?.sourceUsername ?? null,
        sourceUserId: context?.sourceUserId ?? null,
    });
}

export function unavailableReasonFromError(error: unknown): UnavailableReason {
    if (error instanceof ApiClientError) {
        if (error.code === 'auth_expired' || error.code === 'auth') return 'auth_expired';
        if (error.code === 'not_found') return 'not_found';
        if (error.code === 'private') return 'private';
        if (error.code === 'rate_limited') return 'rate_limited';
        if (error.code === 'invalid' || error.code === 'proxy') return 'invalid';
    }
    return 'invalid';
}

function extractUserFromPayload(payload: unknown): Record<string, unknown> | null {
    if (!payload || typeof payload !== 'object') return null;
    const obj = payload as Record<string, unknown>;
    const data = obj.data;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
        return data as Record<string, unknown>;
    }
    if (Array.isArray(data) && data[0] && typeof data[0] === 'object') {
        return data[0] as Record<string, unknown>;
    }
    return null;
}

function extractUsersList(payload: unknown): Record<string, unknown>[] {
    if (!payload || typeof payload !== 'object') return [];
    const data = (payload as Record<string, unknown>).data;
    if (Array.isArray(data)) {
        return data.filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'));
    }
    const single = extractUserFromPayload(payload);
    return single ? [single] : [];
}

/** Resolve usernames → numeric user IDs (batched lookups, ≤50 per request). */
export async function resolveUsernameToIdMap(
    client: ApiClient,
    usernames: string[],
): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const ordered = uniqueStrings(usernames);
    for (const chunk of chunkArray(ordered, BATCH.usernames)) {
        if (chunk.length === 1) {
            try {
                const payload = await client.get(API_PATHS.userByUsername, { username: chunk[0] });
                const user = extractUserFromPayload(payload);
                const id = user?.id ? String(user.id) : null;
                const un = user?.username ? String(user.username).toLowerCase() : chunk[0].toLowerCase();
                if (id) map.set(un, id);
            } catch {
                // caller emits an unavailable row for unresolved usernames
            }
            continue;
        }
        try {
            const payload = await client.get(API_PATHS.userByUsernames, { usernames: joinCsv(chunk) });
            for (const user of extractUsersList(payload)) {
                const id = user.id ? String(user.id) : null;
                const un = user.username ? String(user.username).toLowerCase() : null;
                if (id && un) map.set(un, id);
            }
        } catch {
            // skip chunk; unresolved usernames handled by caller
        }
    }
    return map;
}
