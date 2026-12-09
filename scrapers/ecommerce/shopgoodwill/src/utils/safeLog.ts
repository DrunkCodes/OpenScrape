import { SgwApiError } from '../client/errors.js';

/** User-safe error text — never exposes URLs, hosts, or internals. */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof SgwApiError) {
        if (error.statusCode === 404) return 'The requested item could not be found.';
        if (error.statusCode === 429) return 'Temporarily rate limited. Retrying…';
        if (error.statusCode === 403) return 'Access was limited. Try again with a residential proxy.';
        if (error.statusCode && error.statusCode >= 500) return 'The source is temporarily unavailable.';
        return 'The request could not be completed.';
    }

    if (error instanceof Error) {
        const msg = error.message.toLowerCase();
        if (msg.includes('timeout')) return 'The request timed out. Retrying…';
        if (msg.includes('proxy')) return 'Connection routing issue. Check proxy settings.';
        if (msg.includes('json')) return 'The source returned an unexpected response.';
    }

    return 'Something went wrong while processing this item.';
}
