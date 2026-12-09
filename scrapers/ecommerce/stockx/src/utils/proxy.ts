export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
}

const DEFAULT_COUNTRY = 'us';

/**
 * Local development proxy configuration.
 *
 * A stable egress identity is used for the whole run so the session stays
 * consistent from the first page to the last. Credentials are read from the
 * environment and are never logged or exported.
 */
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
            };
        } catch {
            /* ignore malformed value */
        }
    }

    const host = (process.env.DATAIMPULSE_HOST ?? process.env.PROXY_HOST)?.trim();
    const port = (process.env.DATAIMPULSE_PORT ?? process.env.PROXY_PORT)?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: (process.env.DATAIMPULSE_USER ?? process.env.PROXY_USERNAME)?.trim(),
        password: (process.env.DATAIMPULSE_PASS ?? process.env.PROXY_PASSWORD)?.trim(),
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
    };
}

export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const cc = country.toLowerCase();
    if (username.includes('__cr.')) return username;
    return `${username}__cr.${cc}`;
}

export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/;__sessid\.[^;]+$/, '').replace(/__sessid\.[^;]+$/, '');
    return `${base};__sessid.${sessionId}`;
}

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

/** Describe routing without ever exposing the host or credentials. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    return `Proxy routing enabled (region: ${country}, stable session)`;
}
