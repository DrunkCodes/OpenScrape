/**
 * Local-run proxy configuration.
 *
 * Resolution order:
 *   1. PROXY_URL (single URL)
 *   2. PROXY_HOST / PROXY_PORT / PROXY_USERNAME / PROXY_PASSWORD
 *   3. DATAIMPULSE_HOST / _PORT / _USER / _PASS  (local development defaults)
 *
 * Credentials are read from the environment and are never logged.
 */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

const DEFAULT_COUNTRY = 'us';

/** Local development defaults — override with environment variables. */
const LOCAL_DEFAULTS = {
    host: 'gw.dataimpulse.com',
    port: '10000',
    username: '9b4566cc646d09d44fd7',
    password: '5d40ad8e292f4ede',
};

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

    const country = (
        process.env.DATAIMPULSE_COUNTRY
        ?? process.env.PROXY_COUNTRY
        ?? DEFAULT_COUNTRY
    ).trim().toLowerCase();
    const poolSize = Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8;

    const genericHost = process.env.PROXY_HOST?.trim();
    const genericPort = process.env.PROXY_PORT?.trim();
    if (genericHost && genericPort) {
        return {
            host: genericHost,
            port: genericPort,
            username: process.env.PROXY_USERNAME?.trim(),
            password: process.env.PROXY_PASSWORD?.trim(),
            country,
            poolSize,
        };
    }

    return {
        host: process.env.DATAIMPULSE_HOST?.trim() || LOCAL_DEFAULTS.host,
        port: process.env.DATAIMPULSE_PORT?.trim() || LOCAL_DEFAULTS.port,
        username: process.env.DATAIMPULSE_USER?.trim() || LOCAL_DEFAULTS.username,
        password: process.env.DATAIMPULSE_PASS?.trim() || LOCAL_DEFAULTS.password,
        country,
        poolSize,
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
    // Distinct sessions help when a sticky egress address gets rate-limited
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
