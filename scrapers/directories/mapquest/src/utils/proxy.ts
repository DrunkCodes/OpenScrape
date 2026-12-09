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

/** Local-dev fallback (residential, US). Overridden by any env vars below. */
const LOCAL_FALLBACK: ProxyEnvConfig = {
    host: 'gw.dataimpulse.com',
    port: '10000',
    username: '9b4566cc646d09d44fd7',
    password: '5d40ad8e292f4ede',
    country: DEFAULT_COUNTRY,
    poolSize: 8,
};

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

    const host =
        process.env.DATAIMPULSE_HOST?.trim() || process.env.PROXY_HOST?.trim() || LOCAL_FALLBACK.host;
    const port =
        process.env.DATAIMPULSE_PORT?.trim() || process.env.PROXY_PORT?.trim() || LOCAL_FALLBACK.port;
    if (!host || !port) return null;

    const envUser = process.env.DATAIMPULSE_USER?.trim() || process.env.PROXY_USERNAME?.trim();
    const envPass = process.env.DATAIMPULSE_PASS?.trim() || process.env.PROXY_PASSWORD?.trim();
    const usingFallbackCreds = !envUser || !envPass;

    return {
        host,
        port,
        username: usingFallbackCreds ? LOCAL_FALLBACK.username : envUser,
        password: usingFallbackCreds ? LOCAL_FALLBACK.password : envPass,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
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
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Proxy configured (country: ${country})`;
}
