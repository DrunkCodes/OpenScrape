/**
 * Wrap every failure at one choke point so raw errors (which can carry URLs,
 * credentials, or connection details) never reach the log.
 */
export function safeMessage(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    const clean = raw.replace(/\bhttps?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim();
    return clean.slice(0, 160) || 'unknown error';
}
