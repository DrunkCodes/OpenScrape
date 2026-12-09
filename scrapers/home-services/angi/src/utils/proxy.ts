/**
 * Connection helpers for local runs against a rotating residential pool.
 *
 * Values are read from the environment only — never from source, never logged,
 * never written to the dataset. On the Apify platform this module is not used:
 * the platform's own proxy configuration takes over (see src/main.ts).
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
/** Angi is a US marketplace — the pool stays US-first with a small tail. */
const FALLBACK_COUNTRIES = ['us', 'us', 'ca'] as const;

function firstEnv(...names: string[]): string | undefined {
    for (const name of names) {
        const value = process.env[name]?.trim();
        if (value) return value;
    }
    return undefined;
}

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = firstEnv('PROXY_URL');
    if (proxyUrl) {
        try {
            const parsed = new URL(proxyUrl);
            return {
                host: parsed.hostname,
                port: parsed.port || '80',
                username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
                password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
                country: firstEnv('PROXY_COUNTRY')?.toLowerCase() || DEFAULT_COUNTRY,
                poolSize: Number.parseInt(firstEnv('PROXY_POOL_SIZE') ?? '8', 10) || 8,
            };
        } catch {
            return null;
        }
    }

    const host = firstEnv('DATAIMPULSE_HOST', 'PROXY_HOST');
    const port = firstEnv('DATAIMPULSE_PORT', 'PROXY_PORT');
    if (!host || !port) return null;

    return {
        host,
        port,
        username: firstEnv('DATAIMPULSE_USER', 'PROXY_USERNAME'),
        password: firstEnv('DATAIMPULSE_PASS', 'PROXY_PASSWORD'),
        country: firstEnv('PROXY_COUNTRY')?.toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(firstEnv('PROXY_POOL_SIZE') ?? '8', 10) || 8,
    };
}

/** Pin a session to a country exit. */
export function withCountryRouting(username: string, country = DEFAULT_COUNTRY): string {
    const suffix = `__cr.${country.toLowerCase()}`;
    if (username.includes('__cr.')) return username;
    return `${username}${suffix}`;
}

/** Give a session a stable, unique identifier. */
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

/**
 * Sticky rotating pool. A US marketplace needs US exits; a short tail rotates
 * the neighbouring region so a flagged slot can be swapped out mid-run.
 */
export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = Math.max(1, config.poolSize ?? 8);
    const primarySlots = Math.max(1, Math.ceil(poolSize * 0.75));
    return Array.from({ length: poolSize }, (_, index) => {
        const country =
            index < primarySlots
                ? config.country ?? DEFAULT_COUNTRY
                : FALLBACK_COUNTRIES[index % FALLBACK_COUNTRIES.length];
        const cfg = { ...config, country };
        return buildProxyUrl(cfg, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`);
    });
}

/** Safe, secret-free description for logs. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Connection configured (region: ${country.toUpperCase()})`;
}
