/**
 * Upstream write-endpoint paths, timeouts, and run defaults.
 *
 * The upstream data source is an implementation detail and must never be named
 * in any user-facing surface. Its base URL and API key live only in owner-set
 * environment variables; `redactUpstream()` scrubs any trace from messages.
 */

export const API_PATH_PREFIX = '/tw-v2';

/**
 * All write endpoints are POST under the `/tw-v2` prefix. Verified against the
 * upstream documentation (2026-07). Every request body carries the user's
 * `authToken` and sticky `proxy`.
 */
export const WRITE_PATHS = {
    // Posts
    createPost: `${API_PATH_PREFIX}/interaction/create-post`,
    createPostWithMedia: `${API_PATH_PREFIX}/interaction/create-post-with-media`,
    replyPost: `${API_PATH_PREFIX}/interaction/reply-post`,
    replyPostWithMedia: `${API_PATH_PREFIX}/interaction/reply-post-with-media`,
    quotePost: `${API_PATH_PREFIX}/interaction/create-post-quote`,
    quotePostWithMedia: `${API_PATH_PREFIX}/interaction/create-post-quote-with-media`,
    deletePost: `${API_PATH_PREFIX}/interaction/delete-post`,

    // Engagement
    like: `${API_PATH_PREFIX}/interaction/like-post`,
    unlike: `${API_PATH_PREFIX}/interaction/unlike-post`,
    retweet: `${API_PATH_PREFIX}/interaction/retweet`,
    unretweet: `${API_PATH_PREFIX}/interaction/delete-retweet`,
    bookmark: `${API_PATH_PREFIX}/interaction/bookmark`,
    unbookmark: `${API_PATH_PREFIX}/interaction/delete-bookmark`,
    follow: `${API_PATH_PREFIX}/interaction/follow`,
    unfollow: `${API_PATH_PREFIX}/interaction/unfollow`,

    // Profile
    profileUpdate: `${API_PATH_PREFIX}/profile/update`,
    profileAvatar: `${API_PATH_PREFIX}/profile/avatar`,
    profileBanner: `${API_PATH_PREFIX}/profile/banner`,

    // Lists
    listCreate: `${API_PATH_PREFIX}/list/create`,
    listAddMember: `${API_PATH_PREFIX}/list/add-member`,
    listRemoveMember: `${API_PATH_PREFIX}/list/remove-member`,

    // Communities
    communityPost: `${API_PATH_PREFIX}/interaction/create-community-post`,
    communityPostWithMedia: `${API_PATH_PREFIX}/interaction/create-community-post-with-media`,
    communityReply: `${API_PATH_PREFIX}/interaction/reply-community-post`,
    communityReplyWithMedia: `${API_PATH_PREFIX}/interaction/reply-community-post-with-media`,
    communityQuote: `${API_PATH_PREFIX}/interaction/create-community-quote`,
    communityQuoteWithMedia: `${API_PATH_PREFIX}/interaction/create-community-quote-with-media`,
    communityJoin: `${API_PATH_PREFIX}/interaction/join-community`,
    communityLeave: `${API_PATH_PREFIX}/interaction/leave-community`,

    // Username -> numeric id resolution (read helper, used to accept @handles)
    userByUsername: `${API_PATH_PREFIX}/user/by-username`,
    userByUsernames: `${API_PATH_PREFIX}/user/by-usernames`,
} as const;

/** Batch limit for username -> id resolution. */
export const BATCH = {
    usernames: 50,
} as const;

export const DEFAULTS = {
    maxActions: 50,
    delayBetweenActionsMs: 1_500,
    maxRetries: 3,
    retryBaseDelayMs: 2_000,
    retryMaxDelayMs: 30_000,
    stopOnAuthOrProxyError: true,
} as const;

/** Per-class request timeouts (ms), ported from the reference posting service. */
export const WRITE_TIMEOUTS = {
    /** Lightweight idempotent ops (like, follow, delete, list membership). */
    light: 15_000,
    /** Content-creating ops (post, reply, quote, community post) and media. */
    create: 45_000,
    /** Profile writes (media upload can be slow). */
    profile: 45_000,
} as const;

/** Max media items per post/reply/quote. */
export const MEDIA_MAX_ITEMS = 4;

export function getApiKey(): string {
    const key = process.env.X_DATA_API_KEY?.trim();
    if (!key) {
        throw new Error(
            'Data source is not configured. The actor owner must set the X_DATA_API_KEY environment variable.',
        );
    }
    return key;
}

export const API_BASE_URL = 'https://api.tweetapi.com';

export function getApiBaseUrl(): string {
    const override = process.env.X_DATA_API_BASE_URL?.trim();
    return (override || API_BASE_URL).replace(/\/$/, '');
}

export function isStubMode(): boolean {
    return process.env.X_DATA_API_STUB === '1';
}

/**
 * Strip any trace of the upstream data source (host/URL/provider name) from a
 * message before it reaches logs, dataset rows, or the run summary.
 */
export function redactUpstream(message: string | null | undefined): string {
    if (!message) return message ?? '';
    let out = String(message);
    const base = getApiBaseUrl();
    if (base) {
        out = out.split(base).join('the data source');
        try {
            const host = new URL(base).host;
            if (host) {
                const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                out = out.replace(new RegExp(escaped, 'gi'), 'the data source');
            }
        } catch {
            // base was not a valid URL; nothing more to strip
        }
    }
    out = out.replace(/tweet\s*api/gi, 'the data source');
    return out;
}
