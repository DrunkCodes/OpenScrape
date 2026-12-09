/** Proxy helpers for local DataImpulse-style residential proxies and sticky sessions. */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

const DEFAULT_COUNTRY = 'us';

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = process.env.PROXY_URL?.trim();
    if (proxyUrl) {
        const parsed = new URL(proxyUrl);
        return {
            host: parsed.hostname,
            port: parsed.port || '80',
            username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
            password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
            country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
            poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
        };
    }

    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim(),
        password: process.env.PROXY_PASSWORD?.trim(),
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/**
 * DataImpulse geo-targets via username suffixes.
 * Supports both `__cr.<cc>` (common on Apify docs) and `_country_<cc>` (DataImpulse portal).
 * Prefer the format already present on the username; default to `__cr.`.
 */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const cc = country.toLowerCase();
    if (username.includes('__cr.') || username.includes('_country_') || username.includes('_country-')) {
        return username;
    }
    const mode = (process.env.PROXY_COUNTRY_MODE ?? 'cr').toLowerCase();
    if (mode === 'country' || mode === 'underscore') {
        return `${username}_country_${cc}`;
    }
    return `${username}__cr.${cc}`;
}

export function withSessionId(username: string, sessionId: string): string {
    // Strip prior session tokens (both common styles).
    let base = username.replace(/__sessid\.[^_]+$/i, '');
    base = base.replace(/_session_[A-Za-z0-9]+$/i, '');
    const mode = (process.env.PROXY_SESSION_MODE ?? 'sessid').toLowerCase();
    if (mode === 'underscore' || mode === 'suffix') {
        return `${base}_${sessionId}`;
    }
    return `${base}__sessid.${sessionId}`;
}

export function buildProxyUrl(config: ProxyEnvConfig, sessionId?: string): string {
    let username = config.username;
    const password = config.password;

    if (username && config.country) {
        username = withCountryRouting(username, config.country);
    }
    if (username && sessionId) {
        username = withSessionId(username, sessionId);
    }

    if (username && password) {
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${config.host}:${config.port}`;
    }

    return `http://${config.host}:${config.port}`;
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

export function stickySessionIdForUrl(url: string, prefix = 'ebay'): string {
    let hash = 0;
    for (let i = 0; i < url.length; i++) {
        hash = (Math.imul(31, hash) + url.charCodeAt(i)) | 0;
    }
    return `${prefix}_${Math.abs(hash).toString(36)}`;
}

export function buildStickyProxyUrlsForUrls(
    config: ProxyEnvConfig,
    urls: string[],
    sessionPrefix = 'ebay',
): Map<string, string> {
    const map = new Map<string, string>();
    for (const url of urls) {
        map.set(url, buildProxyUrl(config, stickySessionIdForUrl(url, sessionPrefix)));
    }
    return map;
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `PROXY_COUNTRY=${country} | endpoint=${config.host}:${config.port}`;
}

export function buildStickyProxyConfiguration(config: ProxyEnvConfig, sessionId: string): string {
    return buildProxyUrl(config, sessionId);
}
