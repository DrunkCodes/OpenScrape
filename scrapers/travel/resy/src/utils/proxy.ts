/** Local-development proxy helpers for rotating residential proxies. */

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
            /* fall through to discrete vars */
        }
    }

    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim(),
        password: process.env.PROXY_PASSWORD?.trim(),
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** Append country routing to a proxy username (`__cr.<country>`). */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const base = username.replace(/__cr\.[a-z]{2,3}/i, '');
    return `${base}__cr.${country.toLowerCase()}`;
}

/** Attach a sticky session id to a proxy username (`__sessid.<id>`). */
export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[A-Za-z0-9_-]+$/i, '');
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

/** Proxy session ids accept only simple tokens — strip spaces/punctuation. */
export function sanitizeSessionId(sessionId: string): string {
    const clean = sessionId.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    return clean || `s_${Date.now().toString(36)}`;
}

export function nextSessionId(): string {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Build a per-request proxy resolver from whatever configuration is available.
 * Prefers the platform proxy, falls back to the local environment configuration,
 * and returns null when neither is set. Never throws: a failing platform proxy
 * falls through to the local configuration so enrichment degrades instead of
 * breaking the run.
 */
export function createProxyResolver(options: {
    proxyUrlFactory?: (sessionId: string) => Promise<string | undefined>;
    localProxyConfig?: ProxyEnvConfig | null;
    proxyCountry?: string;
}): () => Promise<string | null> {
    return async () => {
        const sessionId = sanitizeSessionId(nextSessionId());
        if (options.proxyUrlFactory) {
            try {
                const url = await options.proxyUrlFactory(sessionId);
                if (url) return url;
            } catch {
                /* fall through to the local configuration */
            }
        }
        const local = options.localProxyConfig;
        if (local?.host && local.port) {
            return buildProxyUrl(local, options.proxyCountry ?? local.country ?? DEFAULT_COUNTRY, sessionId);
        }
        return null;
    };
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    return `Proxy configured (country: ${country})`;
}
