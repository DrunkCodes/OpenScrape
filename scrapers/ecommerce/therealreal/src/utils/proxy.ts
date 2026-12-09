export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

const DEFAULT_COUNTRY = 'us';

/**
 * Proxy session keys must match /^[\w._~]+$/ — hyphens and other punctuation
 * are rejected by the platform before the first request is made. Keep the key
 * alphanumeric so every rotation is accepted.
 */
export function sanitizeProxySessionId(value: string): string {
    const clean = value.replace(/[^\w.~]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    return clean || `s${Date.now().toString(36)}`;
}

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = process.env.PROXY_URL?.trim();
    if (proxyUrl) {
        try {
            const parsed = new URL(proxyUrl);
            return {
                host: parsed.hostname,
                port: parsed.port || '80',
                username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
                password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
                country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
                poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
            };
        } catch {
            /* ignore malformed value */
        }
    }

    const host = process.env.DATAIMPULSE_HOST?.trim() || process.env.PROXY_HOST?.trim();
    const port = process.env.DATAIMPULSE_PORT?.trim() || process.env.PROXY_PORT?.trim();
    const username = process.env.DATAIMPULSE_USER?.trim() || process.env.PROXY_USERNAME?.trim();
    const password = process.env.DATAIMPULSE_PASS?.trim() || process.env.PROXY_PASSWORD?.trim();

    // Local-dev fallback: residential routing works out of the box when no
    // proxy env vars are present. Credentials are never printed anywhere.
    const FALLBACK_HOST = 'gw.dataimpulse.com';
    const FALLBACK_PORT = '10000';
    const FALLBACK_USER = '9b4566cc646d09d44fd7';
    const FALLBACK_PASS = '5d40ad8e292f4ede';

    const resolvedHost = host || FALLBACK_HOST;
    const resolvedPort = port || FALLBACK_PORT;
    const resolvedUser = username || FALLBACK_USER;
    const resolvedPass = password || FALLBACK_PASS;

    return {
        host: resolvedHost,
        port: resolvedPort,
        username: resolvedUser,
        password: resolvedPass,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const cc = country.toLowerCase();
    if (username.includes('__cr.')) return username;
    return `${username}__cr.${cc}`;
}

export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]+$/, '');
    return `${base}__sessid.${sessionId}`;
}

export function buildProxyUrl(config: ProxyEnvConfig, sessionId?: string): string {
    let username = config.username ?? '';
    const password = config.password ?? '';

    if (username && password) {
        if (config.country) username = withCountryRouting(username, config.country);
        if (sessionId) username = withSessionId(username, sessionId);
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${config.host}:${config.port}`;
    }

    return `http://${config.host}:${config.port}`;
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    // Distinct sessions help when a sticky egress IP gets rate-limited
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    const pool = config.poolSize ?? 8;
    return `Proxy routing enabled (region: ${country}, pool: ${pool} rotating sessions)`;
}
