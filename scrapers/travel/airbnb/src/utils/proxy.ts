/**
 * Local connection helpers.
 *
 * On Apify, connection settings come from the Proxy settings field and
 * `Actor.createProxyConfiguration` handles rotation. These helpers exist so
 * `npm run start:local` can use a rotating pool from environment variables.
 *
 * Nothing here is ever printed: `describeProxyRouting` returns a country-only
 * sentence.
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
            return null;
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

function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    if (username.includes('__cr.')) return username;
    return `${username}__cr.${country.toLowerCase()}`;
}

function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]+$/, '');
    return `${base}__sessid.${sessionId}`;
}

export function buildProxyUrl(config: ProxyEnvConfig, sessionId?: string): string {
    let username = config.username;
    const password = config.password;

    if (username && config.country) username = withCountryRouting(username, config.country);
    if (username && sessionId) username = withSessionId(username, sessionId);

    if (username && password) {
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${config.host}:${config.port}`;
    }
    return `http://${config.host}:${config.port}`;
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = Math.max(1, config.poolSize ?? 8);
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

/** Country-only, connection-safe description for local logs. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Connection configured (country: ${country})`;
}

/** Rotates through a pool, reusing the last URL once the pool is exhausted. */
export function createProxyRotator(urls: string[]): () => Promise<string | undefined> {
    if (!urls.length) return async () => undefined;
    let index = 0;
    return async () => {
        const url = urls[index % urls.length];
        index += 1;
        return url;
    };
}
