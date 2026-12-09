/**
 * Single choke point for turning any thrown error into a clean, user-facing
 * message. Never forwards a raw error — raw errors can carry target URLs,
 * session or connection details. Callers only ever log the sanitized result.
 */

const GENERIC = 'Temporary network issue while fetching details';

/** Strip anything URL-like / credential-like and collapse whitespace. */
function scrub(text: string): string {
    return text
        .replace(/https?:\/\/[^\s"')]+/gi, '[link]')
        .replace(/\b(\d{1,3}\.){3}\d{1,3}(:\d+)?\b/g, '[host]')
        .replace(/\b[\w.-]+\.(com|org|net|io|dev|ai)(:\d+)?\b/gi, '[host]')
        .replace(/(password|passwd|token|secret|apikey|api_key)\s*[:=]\s*\S+/gi, '$1=[redacted]')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Safe, loggable message. Returns a fixed generic string when nothing usable remains. */
export function safeErrorMessage(error: unknown, fallback = GENERIC): string {
    try {
        const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
        const clean = scrub(raw);
        return clean || fallback;
    } catch {
        return fallback;
    }
}

export const SafeMessages = {
    fetchDetails: GENERIC,
    fetchProfile: 'Temporary network issue while loading the business profile',
    fetchReviews: 'Temporary network issue while loading reviews',
} as const;
