/**
 * Upstream API paths, run defaults, env access, and upstream redaction.
 */

export const API_PATH_PREFIX = '/tw-v2';

export const API_PATHS = {
    search: `${API_PATH_PREFIX}/search`,
    userByUsername: `${API_PATH_PREFIX}/user/by-username`,
    userByUsernames: `${API_PATH_PREFIX}/user/by-usernames`,
    userById: `${API_PATH_PREFIX}/user/by-id`,
    userByIds: `${API_PATH_PREFIX}/user/by-ids`,
    userTweets: `${API_PATH_PREFIX}/user/tweets`,
    userTweetsAndReplies: `${API_PATH_PREFIX}/user/tweets-and-replies`,
    tweetDetails: `${API_PATH_PREFIX}/tweet/details`,
    tweetQuotes: `${API_PATH_PREFIX}/tweet/quotes`,
    listTweets: `${API_PATH_PREFIX}/list/tweets`,
    communityTweets: `${API_PATH_PREFIX}/community/tweets`,
} as const;

export const BATCH = {
    usernames: 50,
    userIds: 50,
} as const;

export const DEFAULTS = {
    maxLeads: 0,
    maxRetries: 5,
    retryBaseDelayMs: 2_000,
    retryMaxDelayMs: 30_000,
    perSourceMaxPages: 50,
    perSourceScanCap: 1000,
    /** Stop paging a source after this many consecutive new tweets with no lead (when incremental or after first lead). */
    idleStopAfterNonLeadTweets: 50,
    cursorFlushTimeoutMs: 10_000,
    minRelevance: 0,
    snippetRadius: 120,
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
