/** Proxy helpers for DataImpulse-style rotating residential proxies. */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

const DEFAULT_COUNTRY = 'us';

export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const suffix = `__cr.${country.toLowerCase()}`;
    if (username.includes('__cr.')) return username;
    return `${username}${suffix}`;
}

export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[A-Za-z0-9_-]+$/, '');
    const safe = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || 's1';
    return `${base}__sessid.${safe}`;
}

export function generateSessionId(prefix = 'rp'): string {
    return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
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

export function playwrightProxy(
    config: ProxyEnvConfig,
    country = DEFAULT_COUNTRY,
    sessionId?: string,
): { server: string; username?: string; password?: string } {
    let username = config.username ?? '';
    if (country) username = withCountryRouting(username, country);
    if (sessionId) username = withSessionId(username, sessionId);
    return {
        server: `http://${config.host}:${config.port}`,
        username: username || undefined,
        password: config.password || undefined,
    };
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, config.country, generateSessionId(`p${index}`)),
    );
}
