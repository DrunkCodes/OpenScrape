/**
 * Connection routing for local development runs.
 *
 * Credentials are read from environment variables only (never from input,
 * logs, or output). On the Apify platform the actor uses the platform's
 * residential proxies instead and this module stays unused.
 */

export interface LocalProxyConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
}

const DEFAULT_COUNTRY = 'us';

/** Read local proxy env vars; returns null when none are configured. */
export function readLocalProxyEnv(): LocalProxyConfig | null {
    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim(),
        password: process.env.PROXY_PASSWORD?.trim(),
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
    };
}

function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const suffix = `__cr.${country.toLowerCase()}`;
    if (username.includes('__cr.')) return username;
    return `${username}${suffix}`;
}

function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]+$/, '');
    return `${base}__sessid.${sessionId}`;
}

/** Build a proxy URL with optional country routing and sticky session. */
export function buildLocalProxyUrl(config: LocalProxyConfig, sessionId?: string): string {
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

/** User-safe description — no hosts, ports, or credentials. */
export function describeProxyRouting(config: LocalProxyConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Connection routing enabled (market: ${country.toUpperCase()})`;
}
