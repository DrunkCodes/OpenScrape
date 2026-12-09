/**
 * Single choke point for error sanitation.
 * Raw errors can leak URLs, credentials, or proxy hosts — never forward them.
 */

const SENSITIVE_RE = /(API_KEY|api[_-]?key|proxy|password|passwd|token)/i;

export function safeErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        const msg = error.message || 'unknown error';
        if (SENSITIVE_RE.test(msg) || /https?:\/\//i.test(msg)) {
            return 'Temporary network issue — please retry';
        }
        // Keep it short and safe; strip anything URL-like.
        return msg.replace(/https?:\/\/\S+/g, '[url]').slice(0, 200);
    }
    return 'Temporary network issue — please retry';
}

export function safeLogDetail(): string {
    return 'Temporary network issue while fetching details';
}
