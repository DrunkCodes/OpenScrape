/**
 * User-safe error strings. Raw errors can carry target URLs, connection
 * details, or identity information, so every failure path funnels through
 * these messages instead.
 */

export class SuperpagesUnavailableError extends Error {
    constructor(message = 'Temporary network issue while fetching details') {
        super(message);
        this.name = 'SuperpagesUnavailableError';
    }
}

export class SuperpagesBlockedError extends SuperpagesUnavailableError {
    constructor(message = 'Temporary network issue while fetching details') {
        super(message);
        this.name = 'SuperpagesBlockedError';
    }
}

/** Returns a user-safe error message — never exposes URLs, payloads, or internals. */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof SuperpagesBlockedError) {
        return 'The directory temporarily slowed down this run. Try again, or use a residential connection.';
    }
    if (error instanceof SuperpagesUnavailableError) {
        return 'Temporary network issue while fetching details';
    }
    return 'Something went wrong while processing this item.';
}
