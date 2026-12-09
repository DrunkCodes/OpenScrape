/** DataImpulse-style proxy routing (same pattern as Video Studio + Depop actor). */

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
    const proxyUrl = process.env.PROXY_URL?.trim() || process.env.TIKTOK_PROXY_URL?.trim();
    if (proxyUrl) {
        const parsed = new URL(proxyUrl);
        return {
            host: parsed.hostname,
            port: parsed.port || '80',
            username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
            password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
            country:
                process.env.PROXY_COUNTRY?.trim().toLowerCase() ||
                process.env.TIKTOK_PROXY_COUNTRY?.trim().toLowerCase() ||
                DEFAULT_COUNTRY,
            poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
        };
    }

    const host =
        process.env.PROXY_HOST?.trim() || process.env.TIKTOK_PROXY_HOST?.trim() || '';
    const port =
        process.env.PROXY_PORT?.trim() || process.env.TIKTOK_PROXY_PORT?.trim() || '';
    if (!host || !port) return null;

    return {
        host,
        port,
        username:
            process.env.PROXY_USERNAME?.trim() || process.env.TIKTOK_PROXY_USER?.trim(),
        password:
            process.env.PROXY_PASSWORD?.trim() || process.env.TIKTOK_PROXY_PASSWORD?.trim(),
        country:
            process.env.PROXY_COUNTRY?.trim().toLowerCase() ||
            process.env.TIKTOK_PROXY_COUNTRY?.trim().toLowerCase() ||
            DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** DataImpulse: append __cr.us for US residential rotation. */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const suffix = `__cr.${country.toLowerCase()}`;
    if (username.includes('__cr.')) return username;
    return `${username}${suffix}`;
}

export function withSessionId(username: string, sessionId: string): string {
    // Strip prior sessid suffix (DataImpulse: user__cr.us__sessid.xxx)
    const base = username.replace(/__sessid\..*$/, '');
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

export function nextRotatingProxyUrl(config: ProxyEnvConfig): string {
    const sessionId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    return buildProxyUrl(config, sessionId);
}

export function stickyProxyUrl(config: ProxyEnvConfig, stickyKey = 'tiktok'): string {
    return buildProxyUrl(config, `sticky_${stickyKey}`);
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(
            config,
            `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`,
        ),
    );
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Connection routing enabled (market: ${country.toUpperCase()})`;
}
