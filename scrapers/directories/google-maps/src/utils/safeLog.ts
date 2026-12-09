import { MapsApiError } from './mapsClient.js';

/** Returns a user-safe error message — never exposes URLs, payloads, or internals. */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof MapsApiError) {
        if (error.statusCode === 404) return 'The requested item could not be found.';
        if (error.statusCode === 429) return 'Temporarily rate limited. Retrying…';
        if (error.statusCode === 400) return 'The link or place could not be processed.';
        return 'The request could not be completed. Try again or use a proxy.';
    }

    return 'Something went wrong while processing this item.';
}