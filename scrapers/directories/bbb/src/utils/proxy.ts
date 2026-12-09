/**
 * Residential proxy routing for local runs.
 * Country routing keeps the egress IP aligned with the selected market.
 * Credentials are never logged.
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

function pick(...values: Array<string | undefined>): string | undefined {
    for (const v of values) {
        if (v && v.trim()) return v.trim();
    }
    return undefined;
}

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = pick(process.env.PROXY_URL, process.env.BBB_PROXY_URL);
    if (proxyUrl) {
        try {
            const parsed = new URL(proxyUrl);
            return {
                host: parsed.hostname,
                port: parsed.port || '80',
                username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
                password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
                country: pick(process.env.PROXY_COUNTRY, process.env.BBB_PROXY_COUNTRY)?.toLowerCase() || DEFAULT_COUNTRY,
                poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
            };
        } catch {
            /* fall through to split vars */
        }
    }

    const host = pick(process.env.PROXY_HOST, process.env.DATAIMPULSE_HOST);
    const port = pick(process.env.PROXY_PORT, process.env.DATAIMPULSE_PORT);
    const username = pick(process.env.PROXY_USERNAME, process.env.DATAIMPULSE_USER);
    const password = pick(process.env.PROXY_PASSWORD, process.env.DATAIMPULSE_PASS);

    if (!host || !port) return null;

    return {
        host,
        port,
        username,
        password,
        country: pick(process.env.PROXY_COUNTRY, process.env.BBB_PROXY_COUNTRY)?.toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** DataImpulse: append `__cr.<country>` for country-targeted residential rotation. */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    if (username.includes('__cr.')) return username;
    return `${username}__cr.${country.toLowerCase()}`;
}

export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]*$/, '');
    return `${base}__sessid.${sessionId}`;
}

export function buildProxyUrl(config: ProxyEnvConfig, country = config.country ?? DEFAULT_COUNTRY, sessionId?: string): string {
    let username = config.username ?? '';
    if (username && country) username = withCountryRouting(username, country);
    if (username && sessionId) username = withSessionId(username, sessionId);

    if (username && config.password) {
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}`;
    }
    return `http://${config.host}:${config.port}`;
}

/** Playwright proxy descriptor (separate username/password fields). */
export function playwrightProxy(
    config: ProxyEnvConfig,
    country = config.country ?? DEFAULT_COUNTRY,
    sessionId?: string,
): { server: string; username: string; password: string } {
    let username = config.username ?? '';
    if (country) username = withCountryRouting(username, country);
    if (sessionId) username = withSessionId(username, sessionId);
    return {
        server: `http://${config.host}:${config.port}`,
        username,
        password: config.password ?? '',
    };
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, config.country, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

/** DataImpulse session tokens accept only simple characters. */
export function sanitizeSessionId(sessionId: string): string {
    const clean = sessionId.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    return clean || `s_${Date.now().toString(36)}`;
}

/** Region-aware routing description for logs — never prints host or credentials. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    const pool = config.poolSize ?? 8;
    return `Connection routing enabled (market: ${country}, pool: ${pool} rotating sessions)`;
}
