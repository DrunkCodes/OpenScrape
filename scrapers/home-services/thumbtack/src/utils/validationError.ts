/**
 * A failure the user can fix from the input form.
 *
 * These messages are written for the user and contain no internal detail, so
 * they are shown verbatim. Everything else goes through `safeFailureMessage`
 * before it reaches a log line.
 */
export class ValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ValidationError';
    }
}

export function isValidationError(error: unknown): error is ValidationError {
    return error instanceof ValidationError;
}
