/**
 * Choke point for anything printed to stderr on local crashes: redacts
 * credential-like material and proxy routing so secrets never leak into
 * terminal output. Normal run logs already use fixed sentences only.
 */

const REDACTED = '[redacted]';

export function sanitizeLogText(value: unknown): string {
    let text = value instanceof Error ? (value.stack || value.message) : String(value ?? '');
    // Proxy / credential URLs: http(s)://user:pass@host
    text = text.replace(/https?:\/\/[^/\s]*:[^/\s]*@[^\s'"]+/gi, REDACTED);
    // Explicit secret assignments
    text = text.replace(/(PROXY_PASSWORD|PROXY_USERNAME|APIFY_TOKEN)\s*=\s*['"]?[^\s'"]+/gi, `$1=${REDACTED}`);
    return text;
}
