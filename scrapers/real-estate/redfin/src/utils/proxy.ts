/**
 * Rotating residential connection helpers. Credentials come from owner-only
 * environment variables and are never logged, streamed, or written to storage.
 */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    /** Routing country for the exit point (default `us`). */
    country?: string;
    /** How many rotating sessions to keep available. */
    poolSize?: number;
}

const DEFAULT_COUNTRY = 'us';

/** Reads the owner-configured connection pool from the environment. */
export function readProxyEnv(): ProxyEnvConfig | null {
    const rawUrl = process.env.PROXY_URL?.trim();
    if (rawUrl) {
        try {
            const parsed = new URL(rawUrl);
            return {
                host: parsed.hostname,
                port: parsed.port || '80',
                username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
                password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
                country: (process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY),
                poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
            };
        } catch {
            return null;
        }
    }

    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim() || undefined,
        password: process.env.PROXY_PASSWORD?.trim() || undefined,
        country: (process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY),
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** Adds (or replaces) the country directive so each call can choose an exit region. */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const suffix = `__cr.${country.toLowerCase()}`;
    const base = username.replace(/__cr\.[a-z]{2,3}/i, '');
    return `${base}${suffix}`;
}

/** Adds (or replaces) the session directive so each attempt can use a fresh exit point. */
export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[A-Za-z0-9_-]+$/i, '');
    const sid = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || 's1';
    return `${base}__sessid.${sid}`;
}

/** Builds a single connection string for one attempt. */
export function buildProxyUrl(
    config: ProxyEnvConfig,
    countryOrSessionId?: string,
    maybeSessionId?: string,
): string | undefined {
    // Supported call shapes:
    //   buildProxyUrl(config)                        → default country, no session
    //   buildProxyUrl(config, sessionId)             → default country, sticky session
    //   buildProxyUrl(config, country, sessionId)    → explicit country, sticky session
    const country =
        maybeSessionId !== undefined ? countryOrSessionId ?? DEFAULT_COUNTRY : config.country ?? DEFAULT_COUNTRY;
    const sessionId = maybeSessionId ?? countryOrSessionId;
    let username = config.username;

    if (username) {
        username = withCountryRouting(username, country);
        if (sessionId) username = withSessionId(username, sessionId);
    }

    if (username && config.password) {
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}`;
    }
    if (username) {
        return `http://${encodeURIComponent(username)}@${config.host}:${config.port}`;
    }
    return `http://${config.host}:${config.port}`;
}

/**
 * `true` when the pool is configured with separate username/password entries
 * (needed by clients that take credentials outside the URL).
 */
export function hasSplitCredentials(config: ProxyEnvConfig): boolean {
    return Boolean(config.username && config.password);
}

/** A fresh, short-lived session label (rotates the exit point). */
export function nextSessionId(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Neutral description of the connection pool — never names a host. */
export function describeRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Connection pool ready (country: ${country}, rotating sessions: ${config.poolSize ?? 8})`;
}
