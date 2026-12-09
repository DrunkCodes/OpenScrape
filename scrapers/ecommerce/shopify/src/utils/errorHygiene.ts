/**
 * Secret-free failure mapping.
 *
 * House rule: users never see hosts, addresses, query parameters, selectors, or
 * connection details. Every failure is rebuilt here — at a single choke point —
 * into one fixed user-facing sentence. The raw error object is never logged,
 * not even at debug level (HTTP libraries embed full addresses in messages,
 * and DNS failures name the connection host).
 */

/**
 * An input problem we authored ourselves. Its message is a fixed sentence, so
 * it is safe to show — unlike a library error, which always goes through
 * `safeFailureMessage` instead.
 */
export class InputValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputValidationError';
    }
}

/**
 * Thrown when store records could not be reached at all (as opposed to a search
 * that legitimately returned nothing). Kept as its own type so the user gets an
 * accurate explanation instead of being told to change a valid search term.
 */
export class SourceUnavailableError extends Error {
    constructor() {
        super('Store records could not be reached during this run.');
        this.name = 'SourceUnavailableError';
    }
}

/** The one safe way to turn a thrown value into a user-facing message. */
export function describeInputOrFailure(error: unknown): string {
    return error instanceof InputValidationError ? error.message : safeFailureMessage(error);
}

export type FailureKind =
    | 'blocked'
    | 'rate_limited'
    | 'auth'
    | 'not_found'
    | 'timeout'
    | 'network'
    | 'parse'
    | 'source_unavailable'
    | 'unknown';

const CLASSIFIER: Array<{ kind: FailureKind; pattern: RegExp }> = [
    { kind: 'blocked', pattern: /\b(403|forbidden|captcha|challenge|robot check|blocked|denied)\b/i },
    { kind: 'rate_limited', pattern: /\b(429|503|502|504|too many requests|rate.?limit|busy)\b/i },
    { kind: 'auth', pattern: /\b(401|407|unauthorized|proxy authentication)\b/i },
    { kind: 'not_found', pattern: /\b(404|not found)\b/i },
    { kind: 'timeout', pattern: /\b(timeout|timed out|etimedout|esockettimedout|deadline)\b/i },
    { kind: 'network', pattern: /\b(econn|enet|eai_again|dns|getaddrinfo|socket|tls|ssl|certificate|reset|hang up|network)\b/i },
    { kind: 'parse', pattern: /\b(unexpected token|json|parse|syntaxerror)\b/i },
];

/** Map any thrown value to a failure kind. The raw message is never exposed. */
export function classifyFailure(error: unknown): FailureKind {
    if (error instanceof SourceUnavailableError) return 'source_unavailable';
    const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error);
    for (const { kind, pattern } of CLASSIFIER) {
        if (pattern.test(raw)) return kind;
    }
    return 'unknown';
}

const USER_MESSAGES: Record<FailureKind, string> = {
    blocked: 'A data source refused this run. Retries usually help; otherwise try again later.',
    rate_limited: 'A data source is rate-limiting this run. Lower the workload or try again in a few minutes.',
    auth: 'Connection authentication failed. Try again, or check the Actor connection settings.',
    not_found: 'The requested record could not be found.',
    timeout: 'A data source took too long to respond and the attempt timed out. Try again or reduce the workload.',
    network: 'A network problem interrupted this run. Retries usually help.',
    parse: 'A data source returned an unexpected response format. Try again later.',
    source_unavailable:
        'Store records could not be reached during this run. This is usually a temporary connection problem — your search terms are fine, so try again in a few minutes.',
    unknown: 'An unexpected problem stopped this run. Try again; if it persists, contact support.',
};

/** One fixed user-facing sentence per failure class. No raw details. */
export function safeFailureMessage(error: unknown): string {
    return USER_MESSAGES[classifyFailure(error)];
}
