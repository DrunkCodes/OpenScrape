/**
 * Connection helpers for owner-managed rotating residential access (local runs
 * only — the platform uses Apify's own residential proxy). Secrets never leave
 * this module: nothing here is logged, exported, or written to the dataset.
 */

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

/** Global product surface, so US exits come first. */
const DEFAULT_COUNTRY = 'us';
const FALLBACK_COUNTRIES = ['us', 'gb', 'de', 'fr', 'nl'] as const;

function pick(...values: Array<string | undefined>): string | undefined {
    for (const value of values) {
        const trimmed = value?.trim();
        if (trimmed) return trimmed;
    }
    return undefined;
}

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = pick(process.env.PROXY_URL, process.env.DATAIMPULSE_URL);
    if (proxyUrl) {
        const parsed = new URL(proxyUrl);
        return {
            host: parsed.hostname,
            port: parsed.port || '80',
            username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
            password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
            country: pick(process.env.PROXY_COUNTRY, process.env.DATAIMPULSE_COUNTRY)?.toLowerCase() || DEFAULT_COUNTRY,
            poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
        };
    }

    const host = pick(process.env.DATAIMPULSE_HOST, process.env.PROXY_HOST);
    const port = pick(process.env.DATAIMPULSE_PORT, process.env.PROXY_PORT);
    if (!host || !port) return null;

    return {
        host,
        port,
        username: pick(process.env.DATAIMPULSE_USER, process.env.PROXY_USERNAME),
        password: pick(process.env.DATAIMPULSE_PASS, process.env.PROXY_PASSWORD),
        country: pick(process.env.PROXY_COUNTRY, process.env.DATAIMPULSE_COUNTRY)?.toLowerCase() || DEFAULT_COUNTRY,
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

/**
 * Build a connection URL. Parameter order matters: the country selector must
 * precede the session selector, otherwise the sticky session is not honoured
 * and the exit rotates mid-run (which breaks paired session state).
 */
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

/**
 * Sticky residential pool. US-first: this product targets the global market, so
 * most slots pin US exits; the tail rotates fallback countries.
 */
export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = Math.max(1, config.poolSize ?? 8);
    const primarySlots = Math.max(1, Math.ceil(poolSize * 0.75));
    return Array.from({ length: poolSize }, (_, index) => {
        const country =
            index < primarySlots ? config.country ?? DEFAULT_COUNTRY : FALLBACK_COUNTRIES[index % FALLBACK_COUNTRIES.length];
        const cfg = { ...config, country };
        return buildProxyUrl(cfg, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`);
    });
}

/** Safe, secret-free description for logs. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Connection configured (region: ${country.toUpperCase()})`;
}
