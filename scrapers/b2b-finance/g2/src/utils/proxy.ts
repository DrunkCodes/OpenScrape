/**
 * Proxy helpers for the local-development residential connection (US-first).
 *
 * Credentials never appear in logs or output — `describeProxyRouting` is the
 * only user-facing summary, and it names neither host nor login. The password
 * is read from the environment only (never committed; see .env.example).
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
/** Non-secret defaults so a local run only needs credentials in `.env`. */
const DEFAULT_HOST = 'gw.dataimpulse.com';
const DEFAULT_PORT = '10000';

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

    const username = process.env.DATAIMPULSE_USER?.trim() || process.env.PROXY_USERNAME?.trim();
    const password = process.env.DATAIMPULSE_PASS?.trim() || process.env.PROXY_PASSWORD?.trim();
    // A route without credentials would only yield refused requests — treat it
    // as "not configured" and run unproxied rather than silently fail.
    if (!username || !password) return null;

    return {
        host: process.env.DATAIMPULSE_HOST?.trim() || process.env.PROXY_HOST?.trim() || DEFAULT_HOST,
        port: process.env.DATAIMPULSE_PORT?.trim() || process.env.PROXY_PORT?.trim() || DEFAULT_PORT,
        username,
        password,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** Build a single sticky route for one warm session. */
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

/** Build a pool of distinct-session routes for parallel work. */
export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from(
        { length: poolSize },
        (_, index) => buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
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

/** User-facing routing summary — deliberately free of host and credentials. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    const pool = config.poolSize ?? 8;
    return `Connection routing enabled (region: ${country}, pool: ${pool} rotating sessions)`;
}
