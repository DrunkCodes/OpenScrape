/**
 * Connection helpers — owner-managed pool plus platform fallback.
 *
 * Secrets rule: a built connection string embeds credentials, so it is NEVER
 * logged, exported, or returned to a caller that could print it. Callers only
 * ever hand the value straight to the HTTP layer.
 *
 * Local development reads the owner settings from `.env` (see `.env.example`).
 * A residential US pool with one sticky session per worker is what keeps a run
 * fast and reliable — every worker keeps its own session for its lifetime.
 */
import type { ProxyEnvConfig } from '../types.js';

const DEFAULT_COUNTRY = 'us';
const DEFAULT_POOL_SIZE = 6;

/**
 * Local-dev connection defaults: host and port only. The credentials live in
 * `.env` (gitignored) or in the owner's Console environment — never in the
 * repository, the README, a schema, or a log line.
 */
const LOCAL_HOST = 'gw.dataimpulse.com';
const LOCAL_PORT = '10000';

/** Read owner connection settings from environment variables. */
export function readProxyEnv(): ProxyEnvConfig | null {
    const host = process.env.DATAIMPULSE_HOST?.trim() || process.env.PROXY_HOST?.trim() || LOCAL_HOST;
    const port = process.env.DATAIMPULSE_PORT?.trim() || process.env.PROXY_PORT?.trim() || LOCAL_PORT;
    if (!host || !port) return null;

    const poolSize = Number.parseInt(process.env.PROXY_POOL_SIZE ?? '', 10);
    return {
        host,
        port,
        username: process.env.DATAIMPULSE_USER?.trim() || process.env.PROXY_USERNAME?.trim() || undefined,
        password: process.env.DATAIMPULSE_PASS?.trim() || process.env.PROXY_PASSWORD?.trim() || undefined,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.isFinite(poolSize) && poolSize > 0 ? poolSize : DEFAULT_POOL_SIZE,
    };
}

function withCountry(username: string, country: string): string {
    const base = username.replace(/__cr\.[A-Za-z]{2,3}/gi, '');
    return `${base}__cr.${country.toLowerCase()}`;
}

function withSession(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[^_]+$/i, '');
    const safe = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || 's1';
    return `${base}__sessid.${safe}`;
}

/** A fresh, unguessable session token (the value itself is never surfaced). */
export function newSessionToken(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Build one connection string for the given session.
 * The result embeds credentials — pass it straight to the HTTP layer.
 */
export function buildProxyUrl(config: ProxyEnvConfig, sessionToken?: string): string {
    let username = config.username ?? '';
    if (username) {
        username = withCountry(username, config.country ?? DEFAULT_COUNTRY);
        if (sessionToken) username = withSession(username, sessionToken);
    }

    if (username && config.password) {
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}`;
    }
    if (username) {
        return `http://${encodeURIComponent(username)}@${config.host}:${config.port}`;
    }
    return `http://${config.host}:${config.port}`;
}

/**
 * One session per pool slot. Slots are sticky for their lifetime: a fresh
 * connection for every call is what makes a run slow and unreliable.
 */
export function buildStickyProxyUrls(config: ProxyEnvConfig): string[] {
    const size = Math.max(1, config.poolSize ?? DEFAULT_POOL_SIZE);
    return Array.from({ length: size }, (_, index) =>
        buildProxyUrl(config, `${newSessionToken()}${index}`),
    );
}

/** Safe, credential-free description for logs. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    return `Connection configured (region: ${(config.country ?? DEFAULT_COUNTRY).toUpperCase()}, pool: ${config.poolSize ?? DEFAULT_POOL_SIZE} sessions)`;
}
