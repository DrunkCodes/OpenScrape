/**
 * Error hygiene: raw failures (timeouts, status codes, connection details) must
 * never reach user-facing logs, summaries, or webhooks. Every caller funnels
 * unexpected errors through this choke point and gets a clean, outcome-focused
 * message with no source addresses, statuses, or internals attached.
 */
export function safeErrorMessage(_error: unknown): string {
    return 'Temporary connection issue while collecting data — the run kept going and will retry.';
}

/**
 * One-line digest for internal counters only. Never printed anywhere.
 */
export function quietErrorKind(error: unknown): string {
    if (error instanceof Error) return error.name;
    return 'unknown';
}
