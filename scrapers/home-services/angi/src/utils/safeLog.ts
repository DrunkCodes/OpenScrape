/**
 * Single choke point for failures. Raw transport errors can carry connection
 * details, so only these fixed, user-facing sentences ever reach logs, the run
 * summary, or webhook payloads.
 */

export const FailureMessages = {
    busy: 'The data source is temporarily limiting this run — retrying with a fresh connection…',
    busyFinal:
        'Could not complete this part of the run — the data source is temporarily limiting it. Try again shortly or reduce the run size.',
    timeout: 'A data source request timed out. Try again shortly.',
    network: 'A temporary network problem interrupted part of this run. Try again shortly.',
    noSection:
        'No matching pro directory exists for that trade and location. Check the spelling and include the city and state (e.g. "Austin, TX").',
    unavailable: 'That page is unavailable right now.',
    unexpected: 'Something unexpected interrupted part of this run. Try again shortly.',
} as const;

/** Map any thrown value to a fixed, safe sentence. Never log the raw error. */
export function safeFailureMessage(err: unknown): string {
    if (err instanceof Error) {
        const message = err.message || '';
        if (/timed? ?out|deadline|ETIMEDOUT|ECONNABORTED/i.test(message)) return FailureMessages.timeout;
        if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EPIPE|network|socket|other side closed/i.test(message)) {
            return FailureMessages.network;
        }
        if (/40[34]|429|blocked|rate.?limit|forbidden|challenge|45[02]/i.test(message)) return FailureMessages.busyFinal;
    }
    return FailureMessages.unexpected;
}

/** Short, sanitized sentence for an unexpected internal failure. */
export function sanitizeErrorMessage(_error: unknown): string {
    return 'Temporary network issue — please retry the run';
}
