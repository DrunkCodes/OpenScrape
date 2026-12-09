/**
 * Validate and redact the user's sticky proxy.
 *
 * Format: host:port@user:pass (same as the read Actor's Track B proxy).
 * A stable, user-owned proxy keeps the logged-in account's session IP
 * consistent; Apify rotating residential proxy is never used for writes.
 */

const PROXY_RE = /^[^:@\s]+:\d+@[^:@\s]+:.+$/;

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
