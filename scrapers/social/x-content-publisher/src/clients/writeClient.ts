/**
 * Authenticated write client — authToken + user sticky proxy over the owner's
 * X-API-Key. Every method is a POST; the body always carries `authToken` and
 * `proxy`. Ported from the reference posting service's retry/error contract.
 *
 * Safety model (DETAILED_PLAN.md §C.2):
 *  - Idempotent ops retry on 429 / 5xx / transport.
 *  - Create ops are RETRY-NEVER once dispatched: a post-send timeout is
 *    surfaced as `ambiguous` and never resent (avoids duplicate posts).
 *  - A 2xx create response without a new tweet id is treated as a failure —
 *    we refuse to claim success we cannot prove.
 */

import axios, { type AxiosError } from 'axios';
import {
    getApiBaseUrl,
    getApiKey,
    isStubMode,
    redactUpstream,
    WRITE_TIMEOUTS,
} from '../config/constants.js';
import type { RetryOptions } from '../types.js';
import { ApiClientError, parseRetryAfterHeader, withRetry } from '../utils/retry.js';

export interface WriteClientOptions {
    authToken: string;
    userProxy: string;
    retry: RetryOptions;
}

export interface CreateResult {
    tweetId: string | null;
    url: string | null;
    raw: unknown;
}

const RETRYABLE = (err: unknown): boolean => {
    if (!(err instanceof ApiClientError)) return true;
    if (err.code === 'ambiguous' || err.code === 'auth_expired' || err.code === 'proxy') return false;
    if (err.code === 'not_found' || err.code === 'invalid') return false;
    if (err.status === 429) return true;
    if (err.status === undefined) return true; // transport (pre-dispatch)
    return err.status >= 500;
};

export class WriteClient {
    private readonly baseUrl: string;
    private readonly apiKey: string;
    private readonly authToken: string;
    private readonly userProxy: string;
    private readonly retry: RetryOptions;
    private requestCount = 0;

    constructor(options: WriteClientOptions) {
        this.baseUrl = getApiBaseUrl();
        this.apiKey = getApiKey();
        this.authToken = options.authToken;
        this.userProxy = options.userProxy;
        this.retry = options.retry;
    }

    get upstreamRequestCount(): number {
        return this.requestCount;
    }

    /**
     * Read helper (GET) used only to resolve @usernames to numeric ids so the
     * user can supply handles for follow/unfollow/list membership. Owner key
     * only; no authToken/proxy needed for public reads.
     */
    async get<T = unknown>(path: string, params: Record<string, string>): Promise<T> {
        if (isStubMode()) {
            this.requestCount++;
            return stubGet(path, params) as T;
        }
        return withRetry(
            async () => {
                this.requestCount++;
                try {
                    const response = await axios.request<T>({
                        method: 'GET',
                        url: `${this.baseUrl}${path}`,
                        params,
                        headers: { 'X-API-Key': this.apiKey, Accept: 'application/json' },
                        timeout: WRITE_TIMEOUTS.light,
                    });
                    return response.data;
                } catch (error) {
                    throw this.mapAxiosError(error, false);
                }
            },
            this.retry,
            RETRYABLE,
        );
    }

    /** Idempotent write (like, follow, delete, list membership, join/leave). */
    async post<T = unknown>(
        path: string,
        body: Record<string, unknown>,
        timeoutMs: number = WRITE_TIMEOUTS.light,
    ): Promise<T> {
        return this.request<T>(path, body, timeoutMs, false);
    }

    /**
     * Content-creating write (post, reply, quote, community post). Extracts the
     * new tweet id; throws if a 2xx lacks one. Retry-never on ambiguous timeout.
     */
    async postCreate(
        path: string,
        body: Record<string, unknown>,
        timeoutMs: number = WRITE_TIMEOUTS.create,
    ): Promise<CreateResult> {
        const raw = await this.request<unknown>(path, body, timeoutMs, true);
        const { tweetId, url } = extractCreated(raw);
        if (!tweetId) {
            throw new ApiClientError(
                'The action was accepted but no result id was returned; not treated as success.',
                200,
                'invalid',
            );
        }
        return { tweetId, url, raw };
    }

    private async request<T>(
        path: string,
        body: Record<string, unknown>,
        timeoutMs: number,
        isCreate: boolean,
    ): Promise<T> {
        if (isStubMode()) {
            this.requestCount++;
            return stubResponse(path, body) as T;
        }

        const fullBody = { authToken: this.authToken, proxy: this.userProxy, ...body };

        return withRetry(
            async () => {
                this.requestCount++;
                try {
                    const response = await axios.request<T>({
                        method: 'POST',
                        url: `${this.baseUrl}${path}`,
                        data: fullBody,
                        headers: {
                            'X-API-Key': this.apiKey,
                            Accept: 'application/json',
                            'Content-Type': 'application/json',
                        },
                        timeout: timeoutMs,
                    });
                    return response.data;
                } catch (error) {
                    throw this.mapAxiosError(error, isCreate);
                }
            },
            this.retry,
            RETRYABLE,
        );
    }

    private mapAxiosError(error: unknown, isCreate: boolean): ApiClientError {
        if (!axios.isAxiosError(error)) {
            return new ApiClientError('Could not reach the data source.');
        }
        const ax = error as AxiosError<{ statusCode?: number; message?: string; error?: { message?: string } }>;
        const status = ax.response?.status;

        // No HTTP response: timeout vs transport.
        if (!ax.response) {
            const isTimeout = ax.code === 'ECONNABORTED' || ax.code === 'ETIMEDOUT';
            if (isCreate && isTimeout) {
                // Ambiguous: the write may already have landed. Never retry.
                return new ApiClientError(
                    'Sent but confirmation timed out; not retried to avoid duplicates.',
                    undefined,
                    'ambiguous',
                );
            }
            // Pre-dispatch transport error (or idempotent timeout): safe to retry.
            return new ApiClientError('Could not reach the data source.');
        }

        const bodyMsg = redactUpstream(
            ax.response?.data?.error?.message ?? ax.response?.data?.message ?? ax.message,
        );

        if (status === 429) {
            const retryAfterMs =
                parseRetryAfterHeader(ax.response?.headers?.['retry-after'] as string | undefined) ??
                parseRetryAfterHeader(ax.response?.headers?.['x-ratelimit-reset'] as string | undefined);
            const err = new ApiClientError(`Rate limited; backed off and retried.`, 429, 'rate_limited');
            err.retryAfterMs = retryAfterMs ?? undefined;
            return err;
        }

        if (status === 401 || status === 403) {
            return new ApiClientError('Your X session/token is invalid or expired.', status, 'auth_expired');
        }

        if (status === 407) {
            return new ApiClientError('Your proxy was rejected; check credentials.', status, 'proxy');
        }

        if (status === 404) {
            return new ApiClientError(bodyMsg || 'Target not found.', 404, 'not_found');
        }

        if (status && status >= 400 && status < 500) {
            return new ApiClientError(bodyMsg || `Request rejected (${status}).`, status, 'invalid');
        }

        if (status && status >= 500) {
            return new ApiClientError(bodyMsg || `Temporary upstream error (${status}).`, status);
        }

        return new ApiClientError('Could not reach the data source.');
    }
}

/** Probe the several places the upstream may wrap a new tweet id + url. */
export function extractCreated(payload: unknown): { tweetId: string | null; url: string | null } {
    if (!payload || typeof payload !== 'object') return { tweetId: null, url: null };
    const root = payload as Record<string, unknown>;
    const data = (root.data && typeof root.data === 'object' ? root.data : {}) as Record<string, unknown>;
    const meta = (data.metadata && typeof data.metadata === 'object' ? data.metadata : {}) as Record<string, unknown>;

    const idFrom = (o: Record<string, unknown>): string | null => {
        for (const key of ['tweet_id', 'rest_id', 'id_str', 'retweet_id', 'id']) {
            const v = o[key];
            if ((typeof v === 'string' || typeof v === 'number') && /^\d+$/.test(String(v))) return String(v);
        }
        return null;
    };

    const tweetId = idFrom(meta) ?? idFrom(data) ?? idFrom(root);
    const rawUrl = (meta.url ?? data.url) as string | undefined;
    const author = (meta.author_username ?? data.author_username) as string | undefined;
    const url =
        typeof rawUrl === 'string' && /^https?:\/\/(x\.com|twitter\.com)\//i.test(rawUrl)
            ? rawUrl
            : tweetId
              ? `https://x.com/${author ?? 'i'}/status/${tweetId}`
              : null;

    return { tweetId, url };
}

/**
 * Normalize the flat result fields from any write response envelope.
 *
 * The upstream shapes vary by action family (verified 2026-07):
 *  - content creation → `data.metadata.tweet_id` (+ author_username, url); `data.action = "create_tweet"`.
 *  - retweet          → `data.metadata.retweet_id` (+ original_tweet_id).
 *  - list create      → `data.id` is the new list id (no metadata).
 *  - profile update   → `data.id` is the account id (no metadata).
 *  - engagement/join  → `data.action` + `data.success`; ids echoed in `data.metadata`;
 *                       `data.id` is a receipt/event id.
 *
 * `resultId` is the single most useful identifier for the row: the new tweet id
 * for content, otherwise the created/affected entity id.
 */
export function extractResult(payload: unknown): {
    resultId: string | null;
    resultUrl: string | null;
    apiAction: string | null;
} {
    if (!payload || typeof payload !== 'object') return { resultId: null, resultUrl: null, apiAction: null };
    const root = payload as Record<string, unknown>;
    const data = (root.data && typeof root.data === 'object' ? root.data : {}) as Record<string, unknown>;
    const meta = (data.metadata && typeof data.metadata === 'object' ? data.metadata : {}) as Record<string, unknown>;

    const numeric = (v: unknown): string | null =>
        (typeof v === 'string' || typeof v === 'number') && /^\d+$/.test(String(v)) ? String(v) : null;

    const apiAction = typeof data.action === 'string' ? data.action : null;
    const tweetId = numeric(meta.tweet_id) ?? numeric(meta.retweet_id);
    const resultId =
        tweetId ??
        numeric(data.id) ??
        numeric(meta.list_id) ??
        numeric(meta.community_id) ??
        numeric(meta.user_id);

    const rawUrl = (meta.url ?? data.url) as string | undefined;
    const author = (meta.author_username ?? data.author_username) as string | undefined;
    const resultUrl =
        typeof rawUrl === 'string' && /^https?:\/\/(x\.com|twitter\.com)\//i.test(rawUrl)
            ? rawUrl
            : tweetId
              ? `https://x.com/${author ?? 'i'}/status/${tweetId}`
              : null;

    return { resultId, resultUrl, apiAction };
}

/** Stub for the username-resolution GET reads. */
function stubGet(path: string, params: Record<string, string>): unknown {
    if (path.includes('/user/by-usernames')) {
        const names = (params.usernames ?? '').split(',').filter(Boolean);
        return {
            data: names.map((username, i) => ({ id: `200000000000000000${i + 1}`, username: username.trim() })),
        };
    }
    if (path.includes('/user/by-username')) {
        return { data: { id: '2000000000000000001', username: params.username ?? 'stub_user' } };
    }
    return { data: [] };
}

/** Deterministic stub for X_DATA_API_STUB=1 — never touches the network. */
function stubResponse(path: string, body: Record<string, unknown>): unknown {
    const fakeTweetId = '2000000000000000001';
    const b = body as Record<string, unknown>;

    if (path.includes('/profile/')) {
        return {
            data: {
                id: '10017528',
                username: 'stub_user',
                name: (b.name as string) ?? 'Stub User',
                bio: (b.bio as string) ?? null,
                location: (b.location as string) ?? null,
                website: (b.website as string) ?? null,
                avatar: 'https://x.com/stub_avatar.jpg',
                banner: 'https://x.com/stub_banner.jpg',
            },
        };
    }

    if (path.includes('/list/create')) {
        return {
            data: {
                id: '3001357893980619073',
                name: (b.name as string) ?? 'Stub List',
                description: (b.description as string) ?? '',
                mode: b.isPrivate === false ? 'public' : 'private',
                memberCount: 0,
            },
        };
    }

    if (path.includes('/list/')) {
        return {
            data: {
                id: (b.userId as string) ?? '10017528',
                action: 'list_membership',
                success: true,
                metadata: { user_id: b.userId, list_id: b.listId },
            },
        };
    }

    if (path.includes('join-community') || path.includes('leave-community')) {
        return {
            data: {
                id: '9009992521909111324',
                action: path.includes('join') ? 'join_community' : 'leave_community',
                success: true,
                metadata: {
                    community_id: b.communityId,
                    community_name: 'Stub Community',
                    member_count: 100,
                    role: path.includes('join') ? 'Member' : 'NonMember',
                },
            },
        };
    }

    // Content-creating actions (post / reply / quote / community post) — return a new tweet.
    const isCreate =
        path.includes('create-post') ||
        path.includes('reply-post') ||
        path.includes('create-post-quote') ||
        path.includes('create-community-post') ||
        path.includes('reply-community-post') ||
        path.includes('create-community-quote');
    if (isCreate) {
        return {
            data: {
                id: '1001316498357235765',
                action: path.includes('community') ? 'create_community_post' : 'create_tweet',
                success: true,
                timestamp: new Date().toISOString(),
                metadata: {
                    tweet_id: fakeTweetId,
                    author_username: 'stub_user',
                    text: (b.text as string) ?? '',
                    created_at: 'Thu Oct 02 09:18:22 +0000 2025',
                    url: `https://x.com/stub_user/status/${fakeTweetId}`,
                },
            },
        };
    }

    // Retweet / undo retweet.
    if (path.includes('retweet')) {
        return {
            data: {
                id: '9001647162612562218',
                action: path.includes('delete') ? 'unretweet' : 'retweet',
                success: true,
                metadata: { retweet_id: fakeTweetId, original_tweet_id: b.tweetId, text: 'stub' },
            },
        };
    }

    // Like / unlike / bookmark / remove bookmark — tweet-targeted engagement.
    if (path.includes('like-post') || path.includes('bookmark')) {
        const action = path.includes('unlike')
            ? 'unfavorite'
            : path.includes('like')
              ? 'favorite'
              : path.includes('delete-bookmark')
                ? 'delete_bookmark'
                : 'bookmark';
        return {
            data: { id: '9001647162612560000', action, success: true, metadata: { tweet_id: b.tweetId } },
        };
    }

    // Follow / unfollow.
    if (path.includes('follow')) {
        return {
            data: {
                id: '1001672369752484968',
                action: path.includes('unfollow') ? 'unfollow' : 'follow',
                success: true,
                metadata: { user_id: b.userId },
            },
        };
    }

    // Delete post.
    if (path.includes('delete-post')) {
        return {
            data: {
                id: '1001316498357235700',
                action: 'delete_tweet',
                success: true,
                metadata: { tweet_id: b.tweetId },
            },
        };
    }

    // Fallback envelope.
    return { data: { id: '1000000000000000001', action: 'stub', success: true, metadata: {} } };
}

export function createWriteClient(options: WriteClientOptions): WriteClient {
    return new WriteClient(options);
}
