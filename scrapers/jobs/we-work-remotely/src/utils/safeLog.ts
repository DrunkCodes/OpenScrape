/**
 * Single choke point for error sanitation — never forward raw errors
 * (no URLs, credentials, hosts, or payloads) to logs or output.
 */
export function safeLog(message: string): string {
    const sanitized = message
        .replace(/https?:\/\/[^\s"']+/gi, '[url]')
        .replace(/gw\.[^\s"']+/gi, '[host]')
        .replace(/[A-Za-z0-9]{16,}/g, '[id]');
    if (/fetch|network|socket|timeout|econn|proxy|cloudflare|challenge|429|50\d|403/i.test(sanitized)) {
        return 'Temporary network issue — retrying shortly';
    }
    return sanitized.slice(0, 200) || 'Temporary network issue — retrying shortly';
}

export function safeDetailsMessage(): string {
    return 'Temporary network issue while fetching details';
}
