/**
 * Proxy helpers for LOCAL development runs (DataImpulse-compatible,
 * residential, rotating). Apify platform runs use the platform's own proxy
 * configuration instead — this module is only wired in localMain.
 *
 * Credentials are read from env vars and are never logged or emitted.
 */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
    urls?: string[];
}

const DEFAULT_COUNTRY = 'us';

export function readProxyEnv(): ProxyEnvConfig | null {
    const rawUrls = process.env.PROXY_URLS;
    if (rawUrls && rawUrls.trim()) {
        const urls = rawUrls.split(',').map((u) => u.trim()).filter(Boolean);
        if (urls.length) return { host: '', port: '', urls };
    }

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
            /* fall through */
        }
    }

    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim() || undefined,
        password: process.env.PROXY_PASSWORD?.trim() || undefined,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** Country routing suffix for the local provider's username format. */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const cc = country.toLowerCase();
    if (username.includes('__cr.')) return username;
    const base = username.replace(/_country_[a-z]{2}$/i, '');
    return `${base}__cr.${cc}`;
}

function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]+$/, '');
    return `${base}__sessid.${sessionId}`;
}

export function buildProxyUrl(config: ProxyEnvConfig, sessionId?: string): string {
    if (config.urls && config.urls.length && !sessionId) {
        return config.urls[0];
    }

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
    if (username) {
        return `http://${encodeURIComponent(username)}@${config.host}:${config.port}`;
    }
    return `http://${config.host}:${config.port}`;
}

/** Build a pool of session-differentiated proxy URLs for connection reuse. */
export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    if (config.urls && config.urls.length) return config.urls;
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(
            config,
            `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`,
        ),
    );
}

/** Safe routing description — never includes hosts or credentials. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    return `Connection routing enabled (market: ${country}, rotating residential sessions)`;
}
