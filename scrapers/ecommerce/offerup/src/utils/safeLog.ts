/**
 * Single choke point for failure messages.
 *
 * Every error that could surface to a user passes through here first, so no
 * connection detail, credential, target URL, or raw upstream payload is ever
 * printed. Callers get a short, outcome-only sentence they can log as-is.
 */

/**
 * A user-input problem. Messages are written for the user, so they are shown
 * as-is (unlike unexpected failures, which are always sanitized).
 */
export class InputError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputError';
    }
}

export const SanitizedMessages = {
    listing: 'Temporary network issue while fetching listing details',
    search: 'Temporary network issue while collecting search results',
    sellerListings: 'Temporary network issue while collecting seller inventory',
    sellerProfile: 'Temporary network issue while loading the seller profile',
    sold: 'Temporary network issue while collecting sold items',
    page: 'Temporary network issue while processing that page',
    blocked: 'Location unavailable right now — try a residential connection or retry',
} as const;

const SENSITIVE_PATTERNS: RegExp[] = [
    /https?:\/\/[^\s"']+/gi,
    /\b[\w.-]+@[\w.-]+\b/g,
    /\b(?:proxy|password|passwd|token|secret|api[_-]?key|authorization|cookie)\b[^\s,;]*/gi,
    /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g,
];

/** Strip anything that could leak how data is collected or where it came from. */
export function sanitizeDetail(value: unknown): string {
    let text = typeof value === 'string' ? value : value instanceof Error ? value.message : '';
    if (!text) return '';
    for (const pattern of SENSITIVE_PATTERNS) {
        text = text.replace(pattern, '');
    }
    return text.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Resolve the message that should be logged for a failure.
 * Only the caller-supplied, user-facing fallback is ever returned — never the
 * underlying error text.
 */
export function safeMessage(fallback: string): string {
    return fallback;
}
