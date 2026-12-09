export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

const DEFAULT_COUNTRY = 'us';

// Local-development fallbacks for testing (never logged, never exported).
const FALLBACK_HOST = 'gw.dataimpulse.com';
const FALLBACK_PORT = '10000';
const FALLBACK_USER = '9b4566cc646d09d44fd7';
const FALLBACK_PASS = '5d40ad8e292f4ede';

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

    const host = process.env.PROXY_HOST?.trim() || process.env.DATAIMPULSE_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim() || process.env.DATAIMPULSE_PORT?.trim();
    const username = process.env.PROXY_USERNAME?.trim() || process.env.DATAIMPULSE_USER?.trim();
    const password = process.env.PROXY_PASSWORD?.trim() || process.env.DATAIMPULSE_PASS?.trim();

    if (host && port) {
        return {
            host,
            port,
            username,
            password,
            country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
            poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
        };
    }

    // Local fallback so `start:local` works out of the box.
    if (FALLBACK_HOST && FALLBACK_USER && FALLBACK_PASS) {
        return {
            host: process.env.DATAIMPULSE_HOST?.trim() || FALLBACK_HOST,
            port: process.env.DATAIMPULSE_PORT?.trim() || FALLBACK_PORT,
            username: FALLBACK_USER,
            password: FALLBACK_PASS,
            country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
            poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
        };
    }

    return null;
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
