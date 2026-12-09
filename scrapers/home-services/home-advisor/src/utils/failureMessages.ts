/**
 * Fixed, user-facing failure sentences. All network problems surface through
 * this single choke point — no raw error objects, URLs, hosts, or parameters
 * ever reach logs, the run summary, or webhook payloads.
 */

/** One line per failure class. Never includes URLs, hosts, or parameters. */
export const FailureMessages = {
    blocked: 'The data source is temporarily rate-limiting this run — retrying with a fresh connection…',
    blockedFinal: 'Could not complete this part of the run — the data source is rate-limiting it. Try again shortly or reduce the run size.',
    timeout: 'A data source request timed out. Try again shortly.',
    network: 'A temporary network problem interrupted part of this run. Try again shortly.',
    notFound: 'No matching directory page exists for this category and location. Check the spelling and include the state (e.g. "Austin, TX").',
    unexpected: 'Something unexpected interrupted part of this run. Try again shortly.',
} as const;

/**
 * Map any thrown error to a fixed, safe sentence. Never log the error object.
 */
export function safeFailureMessage(err: unknown): string {
    if (err instanceof Error) {
        const msg = err.message || '';
        if (/timed? ?out|deadline|ETIMEDOUT|ECONNABORTED/i.test(msg)) return FailureMessages.timeout;
        if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EPIPE|network|socket/i.test(msg)) return FailureMessages.network;
        if (/40[34]|429|blocked|rate.?limit|forbidden|challenge/i.test(msg)) return FailureMessages.blockedFinal;
    }
    return FailureMessages.unexpected;
}
