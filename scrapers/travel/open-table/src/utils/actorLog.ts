/**
 * High-level, user-facing log messages.
 *
 * House rule: never expose how data is collected. These strings describe
 * outcomes only — no endpoints, hosts, parameters, status codes, page or
 * request structure. Every failure is rebuilt into a fixed sentence here so a
 * raw error (which can embed a URL or host) is never forwarded to logs,
 * summaries or webhooks.
 */

export const LogMessages = {
    init: 'Preparing to collect…',
    sessionReady: 'Ready.',
    retry: 'Temporary hiccup — retrying…',
    marketStart: (label: string) => `Collecting ${label}…`,
    marketProgress: (label: string, count: number) => `${label}: ${count} collected`,
    marketComplete: (label: string, count: number) => `${label}: ${count} finished`,
    noMoreResults: (label: string) => `${label}: no more results`,
    detailsStart: (count: number) => `Loading ${count} restaurant profile(s)…`,
    detailSaved: (name: string) => `Saved: ${name}`,
    detailFailed: 'A restaurant could not be loaded — skipping it',
    contactsFound: (name: string, count: number) =>
        count > 0 ? `Contact details found for ${name}` : `No contact details for ${name}`,
    contactsFailed: 'Contact discovery failed for one restaurant',

    // Fixed, safe failure sentences (never contain URLs, hosts or parameters).
    failureTimeout: 'This took too long and timed out — please retry.',
    failureNetwork: 'A network problem interrupted collection — please retry.',
    failureGeneric: 'A temporary problem interrupted collection — please retry.',
} as const;

/**
 * Single choke point that turns any thrown error into one fixed user-facing
 * sentence. Never return the error itself or any part of its message.
 */
export function describeFailure(error: unknown): string {
    const raw = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (/timeout|timed out|deadline|etimedout/.test(raw)) return LogMessages.failureTimeout;
    if (/network|socket|econn|enotfound|eai_again|econnrefused|econnreset|tunnel|proxy|tls|dns/.test(raw)) {
        return LogMessages.failureNetwork;
    }
    return LogMessages.failureGeneric;
}
