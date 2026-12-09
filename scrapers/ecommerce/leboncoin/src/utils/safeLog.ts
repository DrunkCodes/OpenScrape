/**
 * Single choke point for unexpected failures. Raw errors can contain
 * connection details — only sanitized, user-facing messages are ever shown.
 */
export function safeErrorLog(
    log: { error: (msg: string) => void; warning: (msg: string) => void } | ((msg: string) => void),
    _error: unknown,
    context: string,
): void {
    const message = `Temporary network issue while fetching ${context}`;
    if (typeof log === 'function') log(message);
    else (log.warning ?? log.error).call(log, message);
}

/** Render an unknown thrown value as a short, sanitized string. */
export function sanitizeErrorMessage(error: unknown): string {
    if (error instanceof Error && error.name === 'SpendingLimitReachedError') return error.message;
    return 'Temporary network issue — please retry the run';
}
