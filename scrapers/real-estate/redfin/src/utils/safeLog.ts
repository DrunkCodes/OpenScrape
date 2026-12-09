/**
 * Single choke point for every user-facing failure message.
 *
 * House rule: the Actor never forwards a raw error. Library errors can embed
 * full addresses, parameters, hosts, and payload fragments, so nothing from an
 * underlying error is ever passed through — every failure is rebuilt into a
 * fixed sentence here. Never log an error object.
 */

export type FailureKind =
    | 'not_found'
    | 'rate_limited'
    | 'unavailable'
    | 'timeout'
    | 'network'
    | 'unknown';

const FIXED_MESSAGES: Record<FailureKind, string> = {
    not_found: 'No data was found for this item.',
    rate_limited: 'The data source is temporarily limiting traffic. Try again shortly.',
    unavailable: 'The data source is temporarily unavailable. Try again shortly.',
    timeout: 'The data source took too long to answer. Try again shortly.',
    network: 'A network problem interrupted collection. Try again shortly.',
    unknown: 'Something went wrong while processing this item.',
};

/** Failure raised by the collection client. Carries a fixed, safe message. */
export class DataCollectionError extends Error {
    readonly kind: FailureKind;

    constructor(kind: FailureKind = 'unknown') {
        super(FIXED_MESSAGES[kind]);
        this.name = 'DataCollectionError';
        this.kind = kind;
    }
}

/** Raised for problems the user can fix themselves (their own message is safe). */
export class InputError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputError';
    }
}

/**
 * Turn anything thrown during a run into one fixed, user-facing sentence.
 * Never returns the underlying message for unexpected errors.
 */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof DataCollectionError) return FIXED_MESSAGES[error.kind];
    if (error instanceof InputError) return error.message;
    if (error instanceof Error && error.name === 'SpendingLimitReachedError') {
        return 'The maximum cost set for this run was reached.';
    }
    return FIXED_MESSAGES.unknown;
}
