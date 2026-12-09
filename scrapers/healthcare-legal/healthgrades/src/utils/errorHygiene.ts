/**
 * Secret-free failure mapping.
 *
 * House rule: users never see hosts, URLs, query parameters, or proxy details.
 * Every failure is rebuilt at this single choke point into one fixed sentence,
 * classified from the raw error WITHOUT ever logging or forwarding the raw
 * error object (HTTP libraries embed full URLs; DNS errors name hosts).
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
    { kind: 'blocked', pattern: /\b(403|forbidden|captcha|challenge|blocked|denied|cloudflare|waf|perimeterx|datadome)\b/i },
    { kind: 'rate_limited', pattern: /\b(429|503|502|504|too many requests|rate.?limit)\b/i },
    { kind: 'auth', pattern: /\b(401|unauthorized|proxy authentication)\b/i },
    { kind: 'not_found', pattern: /\b(404|not found)\b/i },
    { kind: 'timeout', pattern: /\b(timeout|timed out|etimedout|esockettimedout)\b/i },
    { kind: 'network', pattern: /\b(econn|enet|eai_agree|dns|getaddrinfo|socket|tls|ssl|certificate|reset|hang up|network)\b/i },
    { kind: 'parse', pattern: /\b(unexpected token|json|parse|syntaxerror)\b/i },
];

/** Map any thrown value to a failure kind. The raw message is never exposed. */
export function classifyFailure(error: unknown): FailureKind {
    const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error);
    for (const { kind, pattern } of CLASSIFIER) {
        if (pattern.test(raw)) return kind;
    }
    return 'unknown';
}

const USER_MESSAGES: Record<FailureKind, string> = {
    blocked: 'A data source refused this run (access check). Retries usually help; otherwise try again later.',
    rate_limited: 'The data source is rate-limiting this run. Lower concurrency or try again in a few minutes.',
    auth: 'Connection authentication failed. Verify the actor\'s connection settings and try again.',
    not_found: 'The requested record could not be found.',
    timeout: 'A data source took too long to respond and the attempt timed out. Try again or reduce the workload.',
    network: 'A network problem interrupted this run. Retries usually help.',
    parse: 'A data source returned an unexpected response format. Try again later.',
    unknown: 'An unexpected problem stopped this run. Try again; if it persists, contact support.',
};

/** One fixed user-facing sentence per failure class. No raw details. */
export function safeFailureMessage(error: unknown): string {
    return USER_MESSAGES[classifyFailure(error)];
}

/** Wrap a block of work so raw errors never escape into logs or output. */
export async function withSafeErrors<T>(
    work: () => Promise<T>,
    log: { error: (message: string) => void },
): Promise<T> {
    try {
        return await work();
    } catch (error) {
        log.error(safeFailureMessage(error));
        throw error;
    }
}
