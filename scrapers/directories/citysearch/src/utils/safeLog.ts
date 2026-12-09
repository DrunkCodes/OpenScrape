/**
 * User-safe error strings. Raw errors can carry target URLs, connection
 * details, or identity information, so every failure path funnels through
 * these messages instead.
 */

export class CitysearchUnavailableError extends Error {
    constructor(message = 'Temporary network issue while fetching details') {
        super(message);
        this.name = 'CitysearchUnavailableError';
    }
}

export class CitysearchBlockedError extends CitysearchUnavailableError {
    constructor(message = 'Temporary network issue while fetching details') {
        super(message);
        this.name = 'CitysearchBlockedError';
    }
}

/** Returns a user-safe error message — never exposes URLs, payloads, or internals. */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof CitysearchBlockedError) {
        return 'The directory temporarily slowed down this run. Try again, or use a residential connection.';
    }
    if (error instanceof CitysearchUnavailableError) {
        return 'Temporary network issue while fetching details';
    }
    return 'Something went wrong while processing this item.';
}
