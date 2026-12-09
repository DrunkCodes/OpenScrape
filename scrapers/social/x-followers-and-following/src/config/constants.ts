/**
 * Data source API paths, batch sizes, and run defaults.
 *
 * The upstream provider is an implementation detail: its base URL and API key
 * live only in owner-set environment variables and are never surfaced to users.
 */

export const API_PATH_PREFIX = '/tw-v2';

export const API_PATHS = {
    userByUsername: `${API_PATH_PREFIX}/user/by-username`,
    userByUsernames: `${API_PATH_PREFIX}/user/by-usernames`,
    userById: `${API_PATH_PREFIX}/user/by-id`,
    userByIds: `${API_PATH_PREFIX}/user/by-ids`,
    userFollowers: `${API_PATH_PREFIX}/user/followers`,
    userFollowing: `${API_PATH_PREFIX}/user/following`,
    userFollowersList: `${API_PATH_PREFIX}/user/followers-list`,
    userFollowingList: `${API_PATH_PREFIX}/user/following-list`,
    userVerifiedFollowers: `${API_PATH_PREFIX}/user/verified-followers`,
    userSubscriptions: `${API_PATH_PREFIX}/user/subscriptions`,
} as const;

export const BATCH = {
    usernames: 50,
    userIds: 50,
} as const;

export const DEFAULTS = {
    maxItems: 100_000,
    maxRetries: 5,
    retryBaseDelayMs: 2_000,
    retryMaxDelayMs: 30_000,
    /** Per account, per relationship. 0 = unlimited (bounded by maxItems). */
    maxUsersPerAccount: 100,
    minFollowers: 0,
    /** Items requested per page where the endpoint supports a count param. */
    pageSize: 1_000,
    /** Safety valve on cursor pages per (account, relationship); high so maxItems governs. */
    maxPages: 100_000,
} as const;

export const HTTP_TIMEOUT_MS = {
    connect: 10_000,
    read: 60_000,
} as const;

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
