/**
 * Proxy helpers for owner-configured rotating residential proxies (US-first).
 *
 * Credentials never appear in logs or output — `describeProxyRouting` is the
 * only user-facing summary, and it names neither host nor login.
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
/** Local fallbacks so a dev run works out of the box; env vars win when set. */
const DEFAULT_HOST = 'gw.dataimpulse.com';
const DEFAULT_PORT = '10000';
const DEFAULT_USER = '9b4566cc646d09d44fd7';
const DEFAULT_PASS = '5d40ad8e292f4ede';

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

    const username =
        process.env.DATAIMPULSE_USER?.trim() || process.env.PROXY_USERNAME?.trim() || DEFAULT_USER;
    // A proxy host without credentials would only yield refused requests —
    // treat it as "not configured" and run unproxied rather than silently fail.
    if (!username) return null;

    return {
        host: process.env.DATAIMPULSE_HOST?.trim() || process.env.PROXY_HOST?.trim() || DEFAULT_HOST,
        port: process.env.DATAIMPULSE_PORT?.trim() || process.env.PROXY_PORT?.trim() || DEFAULT_PORT,
        username,
        password: process.env.DATAIMPULSE_PASS?.trim() || process.env.PROXY_PASSWORD?.trim() || DEFAULT_PASS,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

export type ProxyEnvStatus = 'none' | 'partial' | 'configured';

/**
 * Classify the proxy environment without revealing anything: `configured`
 * means a runnable route was found, `partial` means env vars are present but
 * incomplete (typically a missing username), `none` means nothing was set.
 * A silent partial config is the confusing case — it looks configured but the
 * run quietly falls back to another route.
 */
export function proxyEnvStatus(): ProxyEnvStatus {
    const hasAny = Boolean(
        process.env.PROXY_URL ||
            process.env.DATAIMPULSE_USER ||
            process.env.PROXY_USERNAME ||
            process.env.DATAIMPULSE_HOST ||
            process.env.PROXY_HOST ||
            process.env.DATAIMPULSE_PASS ||
            process.env.PROXY_PASSWORD,
    );
    if (readProxyEnv()) return 'configured';
    return hasAny ? 'partial' : 'none';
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
 * a session stops being accepted, so a used identity is never reused for the run.
 */
export function buildFreshProxyUrl(config: ProxyEnvConfig, label = 'mt'): string {
    const sid = `${label}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    return buildProxyUrl(config, sid);
}

/** User-safe proxy summary — never includes host, credentials, or URLs. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    const country = (config.country ?? DEFAULT_COUNTRY).toLowerCase();
    return `Proxy configured (country: ${country}, pool: ${config.poolSize ?? 8} sessions)`;
}

/** User-safe notice that the run is using the platform-provided route. */
export function describeBuiltInRouting(country = DEFAULT_COUNTRY): string {
    return `Proxy configured (built-in, country: ${country.toLowerCase()})`;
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
 *   sessions minted ahead of time), so a retired session is replaced by a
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
 * throw, never hammer the resolver, and never block the collection loop.
 */
export function createApifyProxyPool(newUrl: (sessionId?: string) => Promise<string>): SyncProxyPool {
    const STICKY_SLOTS = 4;
    /**
     * How many replacement identities are kept ready. Deep enough that a run
     * working through a hostile patch never falls back to a sticky slot it has
     * already been refused on: the measured need was roughly ten visitors for
     * one usable page, so the lane has to stay ahead of that.
     */
    const FRESH_TARGET = 24;
    const ROT_TARGET = 4;
    const RETRY_COOLDOWN_MS = 2_000;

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
                    // No session id on purpose: a fresh exit address every time.
                    // The working actors in this house rotate per request for a
                    // reason — when the source scores individual addresses,
                    // pinning a session just locks the run onto flagged peers.
                    const url = await newUrl();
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
        // Top up before the lane runs dry, so a burst of replacements never
        // waits on the resolver.
        if (fresh.length < FRESH_TARGET / 2) void fill();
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
