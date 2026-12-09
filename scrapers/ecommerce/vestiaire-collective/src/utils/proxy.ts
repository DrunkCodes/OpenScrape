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
                poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '4', 10) || 4,
            };
        } catch {
            /* ignore malformed value */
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
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '4', 10) || 4,
    };
}

export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const cc = country.toLowerCase();
    if (username.includes('__cr.')) return username;
    return `${username}__cr.${cc}`;
}

/** Playwright proxy descriptor (server URL split from credentials). */
export function playwrightProxy(
    config: ProxyEnvConfig,
    country?: string,
): { server: string; username?: string; password?: string } {
    const cc = (country ?? config.country ?? DEFAULT_COUNTRY).toLowerCase();
    let username = config.username;
    if (username && cc) username = withCountryRouting(username, cc);
    return {
        server: `http://${config.host}:${config.port}`,
        ...(username ? { username } : {}),
        ...(config.password ? { password: config.password } : {}),
    };
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    return `Connection routing enabled (market: ${country})`;
}
