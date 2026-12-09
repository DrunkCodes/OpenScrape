/**
 * Fixed, user-facing failure sentences and the single choke point that maps any
 * thrown error to one of them. Raw error objects, addresses, hosts, and internal
 * details never reach logs, the run summary, or webhook payloads.
 */

/** One line per failure class. Never includes addresses, hosts, or parameters. */
export const FailureMessages = {
    busy: 'The data source is temporarily busy — switching connection and continuing…',
    busyFinal:
        'Could not complete this part of the run — the data source is busy right now. Try again shortly or reduce the run size.',
    timeout: 'A request timed out. Try again shortly.',
    network: 'A temporary network problem interrupted part of this run. Try again shortly.',
    details: 'Temporary network issue while fetching details.',
    notFound:
        'No results exist for that keyword and location. Check the spelling, or try a nearby town, a city, or a postcode.',
    unexpected: 'Something unexpected interrupted part of this run. Try again shortly.',
} as const;

/**
 * Map any thrown error to a fixed, safe sentence. The error object itself is
 * never logged or forwarded.
 */
export function safeFailureMessage(err: unknown): string {
    if (err instanceof Error) {
        const msg = err.message || '';
        if (/timed? ?out|deadline|ETIMEDOUT|ECONNABORTED/i.test(msg)) return FailureMessages.timeout;
        if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EPIPE|network|socket/i.test(msg)) {
            return FailureMessages.network;
        }
        if (/40[34]|429|blocked|rate.?limit|forbidden|challenge/i.test(msg)) return FailureMessages.busyFinal;
    }
    return FailureMessages.unexpected;
}
