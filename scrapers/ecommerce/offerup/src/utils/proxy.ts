/**
 * Local residential connection configuration.
 *
 * Values come from the environment only — credentials are never hard-coded,
 * never logged, and never written to the dataset. Local runs read them from
 * `.env` (git-ignored); the platform run uses the Apify residential connection
 * selected in the Actor input instead.
 */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

/** Local gateway defaults (non-secret public address). */
const DEFAULT_HOST = 'gw.dataimpulse.com';
const DEFAULT_PORT = '10000';
const DEFAULT_COUNTRY = 'us';

function firstDefined(...values: Array<string | undefined>): string | undefined {
    for (const value of values) {
        const trimmed = value?.trim();
        if (trimmed) return trimmed;
    }
    return undefined;
}

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = process.env.PROXY_URL?.trim();
    if (proxyUrl) {
        try {
            const parsed = new URL(proxyUrl);
            return {
                host: parsed.hostname,
                port: parsed.port || DEFAULT_PORT,
                username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
                password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
                country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
                poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
            };
        } catch {
            /* ignore malformed value */
        }
    }

    const host = firstDefined(process.env.DATAIMPULSE_HOST, process.env.PROXY_HOST) ?? DEFAULT_HOST;
    const port = firstDefined(process.env.DATAIMPULSE_PORT, process.env.PROXY_PORT) ?? DEFAULT_PORT;
    const username = firstDefined(process.env.DATAIMPULSE_USER, process.env.PROXY_USERNAME);
    const password = firstDefined(process.env.DATAIMPULSE_PASS, process.env.PROXY_PASSWORD);

    if (!username || !password) return null;

    return {
        host,
        port,
        username,
        password,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const cc = country.toLowerCase();
    if (username.includes('__cr.')) return username;
    return `${username}__cr.${cc}`;
}

export function withSessionId(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]+$/, '');
    return `${base}__sessid.${sessionId}`;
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

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    // Distinct sessions help when a sticky egress IP gets rate-limited
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

/** Safe to log: region and pool size only — never the gateway address or credentials. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    const pool = config.poolSize ?? 8;
    return `Residential connection ready (region: ${country}, pool: ${pool} rotating sessions)`;
}
