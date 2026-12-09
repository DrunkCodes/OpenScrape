/**
 * Owner-side connection helpers — LOCAL DEVELOPMENT ONLY.
 *
 * These settings exist so the Actor can be exercised on a developer machine.
 * They are read exclusively by `localMain.ts` and are never consulted on the
 * platform, where runs always use the Apify residential connection.
 *
 * Secrets rule: a built connection string embeds credentials, so it is NEVER
 * logged, exported, or returned to a caller that could print it. Callers only
 * ever hand the value straight to the HTTP layer.
 */
import type { ProxyEnvConfig } from '../types.js';

const DEFAULT_COUNTRY = 'us';
const DEFAULT_POOL_SIZE = 8;

/** Read owner connection settings from environment variables. */
export function readProxyEnv(): ProxyEnvConfig | null {
    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    const poolSize = Number.parseInt(process.env.PROXY_POOL_SIZE ?? '', 10);
    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim() || undefined,
        password: process.env.PROXY_PASSWORD?.trim() || undefined,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || DEFAULT_COUNTRY,
        poolSize: Number.isFinite(poolSize) && poolSize > 0 ? poolSize : DEFAULT_POOL_SIZE,
    };
}

function withCountry(username: string, country: string): string {
    const base = username.replace(/__cr\.[A-Za-z]{2,3}/gi, '');
    return `${base}__cr.${country.toLowerCase()}`;
}

function withSession(username: string, sessionId: string): string {
    const base = username.replace(/__sessid\.[A-Za-z0-9_-]+$/i, '');
    const safe = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || 's1';
    return `${base}__sessid.${safe}`;
}

/** A fresh, unguessable session token (the value itself is never surfaced). */
export function newSessionToken(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Build one rotating connection string for the given session.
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

/** Safe, credential-free description for logs. */
export function describeProxyRouting(config: ProxyEnvConfig): string {
    return `Connection configured (region: ${(config.country ?? DEFAULT_COUNTRY).toUpperCase()})`;
}
