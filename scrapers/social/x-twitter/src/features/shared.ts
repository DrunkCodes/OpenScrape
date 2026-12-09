/**
 * Shared feature helpers: unavailable rows, filters, user resolution, record push.
 */

import { API_PATHS, BATCH } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeUser, buildUserUrl } from '../normalizers/user.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import type {
    CanonicalTweet,
    CanonicalUserRecord,
    FeatureType,
    NormalizedInput,
    RunContext,
    UnavailableReason,
} from '../types.js';
import { chunkArray, joinCsv, uniqueStrings } from '../utils/batching.js';
import { ApiClientError } from '../utils/retry.js';

export async function pushUnavailable(
    ctx: RunContext,
    inputRef: string,
    reason: UnavailableReason,
    message: string | null,
): Promise<void> {
    await ctx.pushData({
        featureType: 'unavailable',
        scrapedAt: new Date().toISOString(),
        sourceUrl: null,
        inputRef,
        status: 'unavailable',
        reason,
        message,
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

export async function pushUserRecord(
    ctx: RunContext,
    raw: unknown,
    options: {
        featureType: FeatureType;
        inputRef: string;
        includeRaw: boolean;
        aboutAccount?: Record<string, unknown> | null;
    },
): Promise<void> {
    const user = normalizeUser(raw);
    if (options.aboutAccount) {
        user.aboutAccount = options.aboutAccount;
    }
    const record: CanonicalUserRecord = {
        featureType: options.featureType,
        scrapedAt: new Date().toISOString(),
        sourceUrl: user.url ?? buildUserUrl(user.username),
        inputRef: options.inputRef,
        ...user,
    };
    if (options.includeRaw) record.raw = raw;
    await ctx.pushData(record);
}

/** Post-fetch search filters (operators are best-effort only). */
export function passesSearchFilters(tweet: CanonicalTweet, input: NormalizedInput): boolean {
    if (input.searchLanguage) {
        const lang = (tweet.lang ?? '').toLowerCase();
        const want = input.searchLanguage.toLowerCase();
        if (lang && lang !== want && !lang.startsWith(`${want}-`)) return false;
    }
    if (input.searchMinLikes > 0 && (tweet.likeCount ?? 0) < input.searchMinLikes) return false;
    if (input.searchExcludeRetweets && tweet.isRetweet) return false;
    if (input.searchStartDate && tweet.createdAt) {
        if (tweet.createdAt < input.searchStartDate) return false;
    }
    if (input.searchEndDate && tweet.createdAt) {
        if (tweet.createdAt > input.searchEndDate) return false;
    }
    if (input.searchType === 'Photos') {
        const hasPhoto = tweet.media.some((m) => {
            const t = (m.type ?? '').toLowerCase();
            return t === 'photo' || t === 'image';
        });
        if (!hasPhoto) return false;
    }
    if (input.searchType === 'Videos') {
        const hasVideo = tweet.media.some((m) => (m.type ?? '').toLowerCase() === 'video');
        if (!hasVideo) return false;
    }
    return true;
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

/** Resolve usernames → numeric user IDs (batched lookups). */
export async function resolveUsernameToIdMap(
    client: ApiClient,
    usernames: string[],
): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const ordered = uniqueStrings(usernames);
    for (const chunk of chunkArray(ordered, BATCH.usernames)) {
        if (chunk.length === 1) {
            try {
                const payload = await client.get(API_PATHS.userByUsername, {
                    username: chunk[0],
                });
                const user = extractUserFromPayload(payload);
                const id = user?.id ? String(user.id) : null;
                const un = user?.username ? String(user.username).toLowerCase() : chunk[0].toLowerCase();
                if (id) map.set(un, id);
            } catch {
                // caller may push unavailable
            }
            continue;
        }
        try {
            const payload = await client.get(API_PATHS.userByUsernames, {
                usernames: joinCsv(chunk),
            });
            for (const user of extractUsersList(payload)) {
                const id = user.id ? String(user.id) : null;
                const un = user.username ? String(user.username).toLowerCase() : null;
                if (id && un) map.set(un, id);
            }
        } catch {
            // skip chunk
        }
    }
    return map;
}

export async function fetchUsersByIds(
    client: ApiClient,
    userIds: string[],
): Promise<Map<string, Record<string, unknown>>> {
    const out = new Map<string, Record<string, unknown>>();
    const ids = uniqueStrings(userIds);
    for (const chunk of chunkArray(ids, BATCH.userIds)) {
        if (chunk.length === 1) {
            try {
                const payload = await client.get(API_PATHS.userById, { userId: chunk[0] });
                const user = extractUserFromPayload(payload);
                if (user?.id) out.set(String(user.id), user);
            } catch {
                // skip
            }
            continue;
        }
        try {
            const payload = await client.get(API_PATHS.userByIds, { userIds: joinCsv(chunk) });
            for (const user of extractUsersList(payload)) {
                if (user.id) out.set(String(user.id), user);
            }
        } catch {
            // skip
        }
    }
    return out;
}

export async function fetchAboutAccount(
    client: ApiClient,
    username: string,
): Promise<Record<string, unknown> | null> {
    try {
        const payload = await client.get(API_PATHS.userAboutAccount, { username });
        const data = (payload as { data?: unknown })?.data;
        return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

export function extractRootTweetFromDetails(payload: unknown): Record<string, unknown> | null {
    if (!payload || typeof payload !== 'object') return null;
    const data = (payload as Record<string, unknown>).data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const d = data as Record<string, unknown>;
    for (const key of ['tweet', 'mainTweet', 'legacyTweet']) {
        const tw = d[key];
        if (tw && typeof tw === 'object') return tw as Record<string, unknown>;
    }
    return null;
}

export function extractInitialRepliesFromDetails(payload: unknown): Record<string, unknown>[] {
    if (!payload || typeof payload !== 'object') return [];
    const data = (payload as Record<string, unknown>).data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
    const d = data as Record<string, unknown>;
    const out: Record<string, unknown>[] = [];
    for (const key of ['replies', 'conversation', 'thread']) {
        const chunk = d[key];
        if (Array.isArray(chunk)) {
            out.push(...chunk.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')));
        } else if (chunk && typeof chunk === 'object') {
            const inner = (chunk as Record<string, unknown>).tweets ?? (chunk as Record<string, unknown>).data;
            if (Array.isArray(inner)) {
                out.push(...inner.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')));
            }
        }
    }
    return out;
}

export async function pushTweetRecord(
    ctx: RunContext,
    raw: unknown,
    options: {
        featureType: FeatureType;
        inputRef: string;
        query?: string | null;
        includeRaw: boolean;
        parentTweetId?: string | null;
        rootTweetId?: string | null;
        depth?: number | null;
    },
): Promise<CanonicalTweet> {
    const record = normalizeTweet(raw, {
        featureType: options.featureType,
        inputRef: options.inputRef,
        query: options.query ?? null,
        includeRaw: options.includeRaw,
    });
    const row: Record<string, unknown> = { ...record };
    if (options.parentTweetId) row.parentTweetId = options.parentTweetId;
    if (options.rootTweetId) row.rootTweetId = options.rootTweetId;
    if (options.depth != null) row.depth = options.depth;
    await ctx.pushData(row);
    return record;
}
