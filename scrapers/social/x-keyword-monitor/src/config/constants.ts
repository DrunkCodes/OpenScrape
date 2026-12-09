/**
 * Upstream API paths and run defaults. The data source provider is an internal
 * implementation detail and is never named in any user-facing surface.
 */

export const API_PATH_PREFIX = '/tw-v2';

export const API_PATHS = {
    search: `${API_PATH_PREFIX}/search`,
} as const;

/** X search ordering used for monitoring — newest tweets first. */
export const SEARCH_TYPE_LATEST = 'Latest';

export const DEFAULTS = {
    maxItems: 0, // 0 = unlimited within maxItemsCeiling
    maxItemsCeiling: 100_000,
    maxNewPerQuery: 100, // default cap for latest (snapshot) mode
    maxNewPerQueryIncremental: 0, // 0 = unlimited within maxItems on incremental first run
    maxPagesPerQuery: 100,
    maxRetries: 5,
    retryBaseDelayMs: 2_000,
    retryMaxDelayMs: 30_000,
    queryMaxLength: 480,
    webhookBatchSize: 100,
    stateKey: 'default',
} as const;

/** Name of the persistent, cross-run key-value store that holds monitor state. */
export const STATE_STORE_NAME = 'x-keyword-monitor-state';

export const STATE_VERSION = 1;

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
