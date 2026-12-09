/**
 * Secrecy-safe error handling — the single choke point for thrown errors.
 *
 * Raw error objects are never logged or exported: they can embed URLs, hosts,
 * parameters, and proxy details. Every caller maps unknown errors through
 * `safeErrorMessage` before they reach logs, the OUTPUT summary, or webhooks.
 */

/**
 * Rebuild any thrown error into a fixed, user-safe sentence.
 */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof Error && error.name === 'EzlocalClientError') {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404) return 'The requested item could not be found.';
        if (status === 429) return 'Temporarily rate limited. Retrying…';
        if (typeof status === 'number' && status >= 400) {
            return 'The source refused the request — try again, or check the run proxy settings.';
        }
        return 'A temporary network issue interrupted the request. Try again.';
    }
    return 'Something went wrong while processing this item. Try again.';
}
