/**
 * Proxy helpers for owner-configured rotating residential proxies.
 * Credentials never appear in logs or output — describeProxyRouting is the
 * only user-facing summary.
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

    const host = process.env.DATAIMPULSE_HOST?.trim() || process.env.PROXY_HOST?.trim();
    const port = process.env.DATAIMPULSE_PORT?.trim() || process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.DATAIMPULSE_USER?.trim() || process.env.PROXY_USERNAME?.trim(),
        password: process.env.DATAIMPULSE_PASS?.trim() || process.env.PROXY_PASSWORD?.trim(),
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

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
    const poolSize = config.poolSize ?? 8;
    return Array.from({ length: poolSize }, (_, index) =>
        buildProxyUrl(config, `${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 8)}`),
    );
}

/** No session: a fresh address per request (right identity for third-party sites). */
export function buildRotatingProxyUrl(config: ProxyEnvConfig): string {
    return buildProxyUrl(config);
}

/**
 * Mint a brand-new sticky session (unique id → a different address). Used when
 * a session gets blocked, so a blocked identity is never reused for the run.
 */
export function buildFreshProxyUrl(config: ProxyEnvConfig, label = 'sp'): string {
    const sid = `${label}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    return buildProxyUrl(config, sid);
}

/** User-safe proxy summary — never includes host, credentials, or addresses. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Proxy configured (country: ${country}, pool: ${config.poolSize ?? 8} sessions)`;
}

export interface SyncProxyPool {
    /** Pre-resolve URLs before the first request. */
    ready: () => Promise<void>;
    /** False when no identity could be resolved — callers warn once, then run degraded. */
    hasProxy: () => boolean;
    getProxyUrl: () => string | undefined;
    freshProxyUrl: () => string | undefined;
    rotatingProxyUrl: () => string | undefined;
}

/**
 * Bridge Apify's async proxy resolution to the client's synchronous proxy
 * getters. Three separate identity lanes, so the guarantees the client relies
 * on hold on the platform exactly as they do with env-var proxies:
 *
 * - `getProxyUrl`: round-robin over pre-resolved STICKY slots — a stable
 *   identity per slot.
 * - `freshProxyUrl`: hands out a brand-new, never-used identity (spare sticky
 *   sessions minted ahead of time), so a blocked session is replaced by a
 *   genuinely different visitor instead of a recycled one.
 * - `rotatingProxyUrl`: session-less identities — a fresh address per request,
 *   the right identity for third-party sites.
 *
 * `ready()` fills all three lanes before the first request.
 *
 * Failure policy: `newUrl()` is awaited once at startup and then topped up in
 * the background. If the platform returns nothing (no proxy entitled, or a
 * transient error), the getters return `undefined`, the client falls back to
 * its next lane, and the resolver is retried only after a cooldown — they never
 * throw, never hammer the resolver, and never block the scrape loop.
 */
export function createApifyProxyPool(newUrl: (sessionId?: string) => Promise<string>): SyncProxyPool {
    const STICKY_SLOTS = 4;
    const FRESH_TARGET = 4;
    const ROT_TARGET = 4;
    const RETRY_COOLDOWN_MS = 30_000;

    let mintCounter = 0;
    const newSessionId = (): string => {
        mintCounter += 1;
        return `${Date.now().toString(36)}${mintCounter.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    };

    const sticky = Array.from({ length: STICKY_SLOTS }, () => ({ sessionId: newSessionId(), url: undefined as string | undefined }));
    const fresh: string[] = [];
    const rotating: string[] = [];
    let lastFailure = 0;
    let filling: Promise<void> | null = null;

    const canRetry = () => Date.now() - lastFailure > RETRY_COOLDOWN_MS;

    /** Top up every lane. Single-flight, cooldown-gated, never throws. */
    const fill = async (): Promise<void> => {
        if (filling) return filling;
        if (!canRetry()) return;
        filling = (async () => {
            try {
                for (const slot of sticky) {
                    if (slot.url) continue;
                    const url = await newUrl(slot.sessionId);
                    if (!url) {
                        lastFailure = Date.now();
                        return;
                    }
                    slot.url = url;
                }
                while (fresh.length < FRESH_TARGET) {
                    const url = await newUrl(newSessionId());
                    if (!url) {
                        lastFailure = Date.now();
                        return;
                    }
                    fresh.push(url);
                }
                while (rotating.length < ROT_TARGET) {
                    const url = await newUrl();
                    if (!url) {
                        lastFailure = Date.now();
                        return;
                    }
                    rotating.push(url);
                }
            } catch {
                lastFailure = Date.now();
            } finally {
                filling = null;
            }
        })();
        return filling;
    };

    let slotIndex = 0;
    const nextSticky = (): string | undefined => {
        const slot = sticky[slotIndex % STICKY_SLOTS]!;
        slotIndex += 1;
        if (!slot.url) void fill();
        return slot.url;
    };

    const nextFresh = (): string | undefined => {
        const url = fresh.shift();
        if (!url) void fill();
        return url;
    };

    const nextRotating = (): string | undefined => {
        const url = rotating.shift();
        if (!url) void fill();
        return url;
    };

    return {
        ready: fill,
        hasProxy: () => Boolean(sticky[0]?.url || fresh.length || rotating.length),
        getProxyUrl: nextSticky,
        freshProxyUrl: nextFresh,
        rotatingProxyUrl: nextRotating,
    };
}
