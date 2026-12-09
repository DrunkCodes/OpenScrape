/**
 * Secret-free logging and failure mapping.
 *
 * House rule: users never see hosts, addresses, query parameters, selectors, or
 * connection details. Every failure is rebuilt here — at a single choke point —
 * into one fixed user-facing sentence. The raw error object is never logged,
 * not even at debug level (HTTP libraries embed full addresses in messages,
 * and DNS failures name the connection host).
 */

export type FailureKind =
    | 'blocked'
    | 'rate_limited'
    | 'auth'
    | 'not_found'
    | 'timeout'
    | 'network'
    | 'parse'
    | 'unknown';

const CLASSIFIER: Array<{ kind: FailureKind; pattern: RegExp }> = [
    { kind: 'auth', pattern: /\b(407|proxy authentication|authentication required)\b/i },
    { kind: 'rate_limited', pattern: /\b(429|503|502|504|too many requests|rate.?limit|busy)\b/i },
    { kind: 'blocked', pattern: /\b(202|403|forbidden|captcha|challenge|robot check|blocked|denied|unusable)\b/i },
    { kind: 'not_found', pattern: /\b(404|not found)\b/i },
    { kind: 'timeout', pattern: /\b(timeout|timed out|etimedout|esockettimedout|deadline|aborted)\b/i },
    { kind: 'network', pattern: /\b(econn|enet|eai_again|dns|getaddrinfo|socket|tls|ssl|certificate|reset|hang up|network)\b/i },
    { kind: 'parse', pattern: /\b(unexpected token|json|parse|syntaxerror)\b/i },
];

/**
 * Collect the classification text for an error and its causes. The text is used
 * only to pick a user-facing sentence — it is never logged or returned.
 */
function describe(error: unknown, depth = 0): string {
    if (depth > 3 || error === null || error === undefined) return '';
    if (typeof error === 'string') return error;
    const name = (error as { name?: unknown }).name;
    const message = (error as { message?: unknown }).message;
    const cause = (error as { cause?: unknown }).cause;
    const code = (error as { code?: unknown }).code;
    const head = `${typeof name === 'string' ? name : ''} ${typeof code === 'string' ? code : ''} ${typeof message === 'string' ? message : ''}`;
    return `${head} ${describe(cause, depth + 1)}`;
}

/** Map any thrown value to a failure kind. The raw message is never exposed. */
export function classifyFailure(error: unknown): FailureKind {
    const raw = describe(error);
    for (const { kind, pattern } of CLASSIFIER) {
        if (pattern.test(raw)) return kind;
    }
    return 'unknown';
}

const USER_MESSAGES: Record<FailureKind, string> = {
    blocked: 'A data source refused this attempt. Retries usually help; otherwise try again later.',
    rate_limited: 'A data source is rate-limiting this run. Lower the workload or try again in a few minutes.',
    auth: 'Connection authentication failed. Verify the run connection settings and try again.',
    not_found: 'The requested record could not be found.',
    timeout: 'A data source took too long to respond and the attempt timed out. Try again or reduce the workload.',
    network: 'Temporary network issue while fetching details.',
    parse: 'A data source returned an unexpected response format. Try again later.',
    unknown: 'An unexpected problem stopped this run. Try again; if it persists, contact support.',
};

/** One fixed user-facing sentence per failure class. No raw details. */
export function safeFailureMessage(error: unknown): string {
    return USER_MESSAGES[classifyFailure(error)];
}

/**
 * Log a failure without ever forwarding the raw error text.
 * @param log Sink supplied by the run context.
 */
export function safeLogError(log: (message: string) => void, prefix: string, error: unknown): void {
    log(`${prefix} ${safeFailureMessage(error)}`);
}
