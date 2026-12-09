/**
 * User-safe error text — never exposes URLs, headers, hosts, or internals.
 * This is the single choke point for error messages that reach logs or users.
 */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        const msg = error.message.toLowerCase();
        if (msg.includes('timeout') || msg.includes('etimedout') || msg.includes('esockettimedout')) {
            return 'The source took too long to respond. Retrying…';
        }
        if (msg.includes('proxy') || msg.includes('socket') || msg.includes('connect')) {
            return 'Connection routing issue. Try again with a residential proxy.';
        }
        if (msg.includes('429') || msg.includes('rate')) {
            return 'Temporarily rate limited. Retrying…';
        }
        if (msg.includes('403') || msg.includes('forbidden')) {
            return 'Access was limited. Try again with a residential proxy.';
        }
        if (msg.includes('404') || msg.includes('not found')) {
            return 'The requested item could not be found.';
        }
        if (msg.includes('5')) {
            return 'The source is temporarily unavailable.';
        }
    }
    return 'Something went wrong while processing this item.';
}
