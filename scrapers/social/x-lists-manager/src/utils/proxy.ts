/**
 * Assemble and validate the user's sticky proxy for MANAGE (write) operations.
 *
 * Format: host:port@user:pass. A stable, user-owned proxy keeps the logged-in
 * account's session IP consistent — Apify's rotating proxy must never be used
 * for logged-in actions, because switching IPs triggers security challenges.
 */

import type { ActorInput } from '../types.js';

const PROXY_RE = /^[^:@\s]+:\d+@[^:@\s]+:.+$/;

function trimStr(value: string | undefined): string {
    return (value ?? '').trim();
}

/**
 * Build the sticky proxy into `host:port@user:pass`. A full `userProxy` string
 * wins (advanced escape hatch); otherwise it is built from the separate
 * host/port/username/password fields. Returns '' if nothing usable is given.
 */
export function buildProxy(input: ActorInput): string {
    const full = trimStr(input.userProxy);
    if (full) return full;

    const host = trimStr(input.proxyHost);
    const port = String(input.proxyPort ?? '').trim();
    const user = trimStr(input.proxyUsername);
    const pass = trimStr(input.proxyPassword);

    if (!host && !port && !user && !pass) return '';
    return `${host}:${port}@${user}:${pass}`;
}

export function isValidProxy(proxy: string): boolean {
    return PROXY_RE.test(proxy.trim());
}

/** A log-safe label that never exposes the password. */
export function redactedProxyLabel(proxy: string): string {
    const trimmed = proxy.trim();
    const at = trimmed.indexOf('@');
    if (at === -1) return 'proxy(hidden)';
    const hostPort = trimmed.slice(0, at);
    const cred = trimmed.slice(at + 1);
    const user = cred.split(':')[0] ?? '';
    return `${hostPort}@${user}:***`;
}
