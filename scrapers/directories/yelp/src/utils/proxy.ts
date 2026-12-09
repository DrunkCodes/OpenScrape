/**
 * DataImpulse proxy routing for the browserless Yelp client.
 * Gateway-country aware: each Yelp gateway domain (yelp.fr, yelp.it, …) is
 * paired with a matching-country residential IP via `__cr.<country>` routing.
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

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = process.env.PROXY_URL?.trim() || process.env.YELP_PROXY_URL?.trim();
    if (proxyUrl) {
        try {
            const parsed = new URL(proxyUrl);
            return {
                host: parsed.hostname,
                port: parsed.port || '80',
                username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
                password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
                country:
                    process.env.PROXY_COUNTRY?.trim().toLowerCase() ||
                    process.env.YELP_PROXY_COUNTRY?.trim().toLowerCase() ||
                    DEFAULT_COUNTRY,
                poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
            };
        } catch {
            /* fall through */
        }
    }

    const host = process.env.PROXY_HOST?.trim() || process.env.YELP_PROXY_HOST?.trim() || '';
    const port = process.env.PROXY_PORT?.trim() || process.env.YELP_PROXY_PORT?.trim() || '';
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim() || process.env.YELP_PROXY_USER?.trim(),
        password: process.env.PROXY_PASSWORD?.trim() || process.env.YELP_PROXY_PASSWORD?.trim(),
        country:
            process.env.PROXY_COUNTRY?.trim().toLowerCase() ||
            process.env.YELP_PROXY_COUNTRY?.trim().toLowerCase() ||
            DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** DataImpulse: append `__cr.<country>` for country-targeted residential rotation. */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const suffix = `__cr.${country.toLowerCase()}`;
    if (username.includes('__cr.')) return username;
    return `${username}${suffix}`;
}

export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]*$/, '').replace(/__cr\.[a-z]+/, (m) => m);
    return `${base}__sessid.${sessionId}`;
}

export function buildProxyUrl(
    config: ProxyEnvConfig,
    country = DEFAULT_COUNTRY,
    sessionId?: string,
): string {
    let username = config.username;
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
    country = DEFAULT_COUNTRY,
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

export function requireProxyEnv(): ProxyEnvConfig {
    const config = readProxyEnv();
    if (!config) {
        throw new Error(
            'Proxy configuration missing. Set PROXY_HOST/PROXY_PORT/PROXY_USERNAME/PROXY_PASSWORD (or PROXY_URL) in .env.',
        );
    }
    return config;
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, config.country, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    return `Connection routing enabled (market: ${country})`;
}
