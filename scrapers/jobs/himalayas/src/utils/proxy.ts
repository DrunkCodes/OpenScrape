/**
 * Proxy helpers. Credentials are read from env vars only and never logged,
 * printed, or exported.
 *
 * Local runs use a residential gateway. Both generic PROXY_* vars and
 * DATAIMPULSE_* aliases are understood; explicit PROXY_* wins.
 */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
    /** Explicit pool of full proxy URLs (highest priority). */
    urls?: string[];
}

const DEFAULT_COUNTRY = 'us';

function first(...values: Array<string | undefined>): string | undefined {
    for (const v of values) {
        const t = v?.trim();
        if (t) return t;
    }
    return undefined;
}

export function readProxyEnv(): ProxyEnvConfig | null {
    const rawUrls = process.env.PROXY_URLS;
    if (rawUrls && rawUrls.trim()) {
        const urls = rawUrls
            .split(',')
            .map((u) => u.trim())
            .filter(Boolean);
        if (urls.length) return { host: '', port: '', urls };
    }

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

    const host = first(process.env.PROXY_HOST, process.env.DATAIMPULSE_HOST);
    const port = first(process.env.PROXY_PORT, process.env.DATAIMPULSE_PORT);
    if (!host || !port) return null;

    return {
        host,
        port,
        username: first(process.env.PROXY_USERNAME, process.env.DATAIMPULSE_USER),
        password: first(process.env.PROXY_PASSWORD, process.env.DATAIMPULSE_PASS),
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
    const base = username.replace(/__sessid\.[A-Za-z0-9_-]+$/i, '');
    const sid = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || 's1';
    return `${base}__sessid.${sid}`;
}

export interface BuildProxyOptions {
    country?: string;
    session?: string;
}

export function buildProxyUrl(config: ProxyEnvConfig, opts?: BuildProxyOptions): string {
    if (config.urls && config.urls.length && !opts?.country && !opts?.session) {
        return config.urls[0];
    }

    let username = config.username;
    if (username && (config.country || opts?.country)) {
        username = withCountryRouting(username, opts?.country ?? config.country ?? DEFAULT_COUNTRY);
    }
    if (username && opts?.session) {
        username = withSessionId(username, opts.session);
    }

    if (username && config.password) {
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}`;
    }
    if (username) {
        return `http://${encodeURIComponent(username)}@${config.host}:${config.port}`;
    }
    return `http://${config.host}:${config.port}`;
}

export function nextSessionId(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    if (config.urls && config.urls.length) return config.urls;
    const poolSize = Math.max(1, config.poolSize ?? 6);
    return Array.from({ length: poolSize }, () =>
        buildProxyUrl(config, {
            country: config.country,
            session: nextSessionId(),
        }),
    );
}

/** Log-safe routing description — no credentials, no host. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Proxy configured (country: ${country})`;
}
