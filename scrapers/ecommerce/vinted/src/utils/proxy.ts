/**
 * Residential proxy helpers for local runs.
 *
 * Reads DATAIMPULSE_* from the environment, falling back to local defaults so
 * `npm run start:local` works out of the box. Credentials and hosts are never
 * logged, echoed, or returned in dataset rows / webhooks.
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

/** Local-development fallbacks (residential, rotating market egress). */
const LOCAL_FALLBACK = {
    host: 'gw.dataimpulse.com',
    port: '10000',
    username: '9b4566cc646d09d44fd7',
    password: '5d40ad8e292f4ede',
} as const;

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

    const host = process.env.DATAIMPULSE_HOST?.trim() || LOCAL_FALLBACK.host;
    const port = process.env.DATAIMPULSE_PORT?.trim() || LOCAL_FALLBACK.port;
    const username = process.env.DATAIMPULSE_USER?.trim() || LOCAL_FALLBACK.username;
    const password = process.env.DATAIMPULSE_PASS?.trim() || LOCAL_FALLBACK.password;

    if (!host || !port) return null;

    return {
        host,
        port,
        username: username || undefined,
        password: password || undefined,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.DATAIMPULSE_POOL_SIZE ?? '8', 10) || 8,
    };
}

export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const suffix = `__cr.${country.toLowerCase()}`;
    if (username.includes('__cr.')) return username;
    return `${username}${suffix}`;
}

export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]+$/, '');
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
    // Distinct sessions help when a sticky egress IP gets rate-limited.
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    const pool = config.poolSize ?? 8;
    return `Connection routing enabled (market: ${country}, pool: ${pool} rotating sessions)`;
}
