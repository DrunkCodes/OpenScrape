/** Local connection routing helpers (DataImpulse rotating residential). */

export type ProxyMode = 'rotating' | 'sticky';

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
    mode?: ProxyMode;
}

const DEFAULT_COUNTRY = 'us';
const DEFAULT_MODE: ProxyMode = 'rotating';

/** DataImpulse: 823 = rotating HTTP residential, 10000–20000 = sticky sessions. */
export const DATAIMPULSE_ROTATING_PORT = '823';
export const DATAIMPULSE_STICKY_PORT = '10000';

export function readProxyEnv(): ProxyEnvConfig | null {
    const proxyUrl = process.env.PROXY_URL?.trim();
    const mode = parseProxyMode(process.env.PROXY_MODE);

    if (proxyUrl) {
        const parsed = new URL(proxyUrl);
        return {
            host: parsed.hostname,
            port: parsed.port || DATAIMPULSE_ROTATING_PORT,
            username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
            password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
            country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
            poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
            mode,
        };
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
        mode,
    };
}

function parseProxyMode(value: string | undefined): ProxyMode {
    const normalized = (value ?? DEFAULT_MODE).trim().toLowerCase();
    return normalized === 'sticky' ? 'sticky' : 'rotating';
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

function freshSessionId(): string {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Mint a new rotating residential session (new US IP per call). */
export function buildRotatingProxyUrl(config: ProxyEnvConfig): string {
    return buildProxyUrl(config, freshSessionId());
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, () => buildRotatingProxyUrl(config));
}

export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toUpperCase();
    const mode = config.mode ?? DEFAULT_MODE;
    return `Residential proxy (${mode}) → ${country} via ${config.host}:${config.port}`;
}

/** Returns a getter that supplies a fresh rotating US IP on every request. */
export function createProxyGetter(config: ProxyEnvConfig): () => Promise<string> {
    const mode = config.mode ?? DEFAULT_MODE;

    if (mode === 'sticky') {
        const pool = buildRotatingProxyUrls(config);
        let index = 0;
        return async () => {
            const url = pool[index % pool.length];
            index += 1;
            return url;
        };
    }

    return async () => buildRotatingProxyUrl(config);
}