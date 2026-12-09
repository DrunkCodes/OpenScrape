/**
 * Single choke point for user-facing failure sentences. Raw library errors,
 * addresses, and route details never leave the client — every failure maps
 * to one fixed sentence.
 */

export const FailureMessages = {
    busy: 'Directory is busy — retrying shortly.',
    busyFinal: 'Temporary network issue while collecting directory pages. Please retry shortly.',
    network: 'Temporary network issue while reaching the directory. Please retry shortly.',
    details: 'Temporary network issue while fetching details — search card saved.',
    notFound: 'No matching directory page found.',
    unexpected: 'Temporary issue during collection — partial results were saved.',
} as const;

/** Map any raw error to a fixed user-facing sentence (never the raw text). */
export function safeFailureMessage(_error: unknown): string {
    return FailureMessages.busyFinal;
}
