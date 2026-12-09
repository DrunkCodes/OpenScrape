/**
 * Single choke point for user-facing failure messages.
 * Raw errors can carry connection details, so they are never forwarded.
 */

const FALLBACK = 'Temporary network issue — please retry in a moment';

export function safeMessage(context: 'search' | 'details' | 'reviews' | 'page'): string {
    switch (context) {
        case 'search':
            return 'Temporary network issue while searching businesses';
        case 'details':
            return 'Temporary network issue while fetching details';
        case 'reviews':
            return 'Temporary network issue while fetching reviews';
        case 'page':
            return 'Temporary network issue while loading page';
        default:
            return FALLBACK;
    }
}

/** Strip any raw error down to the fixed user-safe sentence. */
export function toSafeError(context: 'search' | 'details' | 'reviews' | 'page'): Error {
    return new Error(safeMessage(context));
}
