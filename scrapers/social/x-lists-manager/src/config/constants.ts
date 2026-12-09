/**
 * Upstream API paths, batch sizes, timeouts, and run defaults.
 *
 * The upstream data source is an owner-only implementation detail and must
 * never be named in any user-facing surface (README, schema, dataset rows,
 * logs, or errors). Its base URL and API key live only in owner-set env vars;
 * `redactUpstream()` scrubs any trace from messages before they escape.
 */

export const API_PATH_PREFIX = '/tw-v2';

/**
 * Verified endpoint paths (kept here so a single edit re-points the whole
 * Actor). Reads are GET (owner key only). Writes are POST under the same
 * prefix and their body always carries the user's `authToken` + `proxy`.
 */
export const API_PATHS = {
    // Read (GET, owner key): listId + optional cursor.
    listDetails: `${API_PATH_PREFIX}/list/details`,
    listTweets: `${API_PATH_PREFIX}/list/tweets`,
    listMembers: `${API_PATH_PREFIX}/list/members`,
    listFollowers: `${API_PATH_PREFIX}/list/followers`,

    // Write (POST, authToken + proxy in body).
    listCreate: `${API_PATH_PREFIX}/list/create`,
    listAddMember: `${API_PATH_PREFIX}/list/add-member`,
    listRemoveMember: `${API_PATH_PREFIX}/list/remove-member`,
    listUpdate: `${API_PATH_PREFIX}/list/update`,
    listDelete: `${API_PATH_PREFIX}/list/delete`,

    // Username -> numeric id resolution (public read helper, owner key).
    userByUsername: `${API_PATH_PREFIX}/user/by-username`,
    userByUsernames: `${API_PATH_PREFIX}/user/by-usernames`,
} as const;

/** Batch limit for username -> id resolution. */
export const BATCH = {
    usernames: 50,
} as const;

export const DEFAULTS = {
    // Global read caps.
    maxItems: 100_000,
    // 0 = unlimited. A hard ceiling on total upstream requests per run, shared
    // across read + write clients — the single lever to bound subscription cost.
    maxUpstreamRequests: 0,
    maxTweetsPerList: 500,
    maxMembersPerList: 0,
    maxFollowersPerList: 0,
    maxPagesPerList: 10,

    // Retry / backoff.
    maxRetries: 5,
    retryBaseDelayMs: 2_000,
    retryMaxDelayMs: 30_000,

    // Write safety.
    maxActions: 50,
    delayBetweenActionsMs: 1_500,
    stopOnAuthOrProxyError: true,
} as const;

export const HTTP_TIMEOUT_MS = {
    /** Public reads (list details / tweets / members / followers). */
    read: 60_000,
    /** Idempotent writes (add / remove member). */
    write: 15_000,
    /** State-changing writes (create / update / delete list). */
    mutate: 30_000,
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
 * Strip any trace of the upstream data source (host / URL / provider name)
 * from a message before it reaches logs, dataset rows, or the run summary.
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
