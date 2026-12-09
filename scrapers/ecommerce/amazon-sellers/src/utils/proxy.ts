import type { ProxyConfig } from '../types.js';

/**
 * Proxy URL builders.
 *
 * SECRECY RULE: proxy credentials and hosts must never reach logs, output,
 * errors, or docs. These builders are only called with owner-only config
 * (platform proxy service or local .env) and their results are never logged.
 */

/**
 * Username-parameter syntax for rotating residential proxies:
 *   login__cr.us;sessid.abc123:password@gateway:port
 * - `cr.<iso>`  : country targeting (free)
 * - `sessid.<id>`: sticky session — keep one IP for a request chain,
 *   rotate to a fresh id to get a new IP after a block.
 */
export function buildProxyUrl(
    config: ProxyConfig,
    options: { country?: string; sessionId?: string } = {},
): string {
    let username = config.login;
    const params: string[] = [];
    if (options.country) params.push(`cr.${options.country.toLowerCase()}`);
    if (options.sessionId) params.push(`sessid.${options.sessionId}`);
    if (params.length) username += `__${params.join(';')}`;
    return `http://${username}:${config.password}@${config.host}:${config.port}`;
}

const SESSION_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newSessionId(length = 10): string {
    let id = '';
    for (let i = 0; i < length; i++) {
        id += SESSION_ALPHABET[Math.floor(Math.random() * SESSION_ALPHABET.length)];
    }
    return id;
}

/** User-safe proxy description — no hosts, no credentials. */
export function describeProxyRouting(country?: string): string {
    return `Residential proxy routing enabled (country: ${(country ?? 'us').toLowerCase()})`;
}
