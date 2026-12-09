/**
 * High-level, user-facing log messages.
 *
 * House rule: never expose how data is collected. These strings describe
 * outcomes only — no hosts, endpoints, parameters, status codes, page or
 * request structure. Every failure is rebuilt into a fixed sentence here so a
 * raw error (which can embed a host or URL) is never forwarded to logs,
 * run summaries or webhooks.
 */

export const LogMessages = {
    init: 'Preparing to collect…',
    sessionReady: 'Ready.',
    retry: 'Temporary hiccup — retrying…',
    rateLimited: 'Busy right now — slowing down briefly…',
    marketStart: (label: string) => `Collecting ${label}…`,
    marketProgress: (label: string, count: number) => `${label}: ${count} collected`,
    marketComplete: (label: string, count: number) => `${label}: ${count} finished`,
    noMoreResults: (label: string) => `${label}: no more results`,
    catalogStart: 'Scanning the full catalog…',
    catalogProgress: (count: number) => `Catalog: ${count} collected`,
    catalogComplete: (count: number) => `Catalog finished: ${count} venues`,
    detailsStart: (count: number) => `Loading ${count} venue profile(s)…`,
    detailsProgress: (found: number, total: number) => `Profiles resolved: ${found}/${total}`,
    detailSaved: (name: string) => `Saved: ${name}`,
    detailFailed: 'A venue could not be loaded — skipping it',
    noVenueFound: (ref: string) => `No venue matched: ${ref}`,
    dedupeNote: (count: number) => `${count} duplicate venue(s) skipped`,
    webhookEnabled: 'Webhook enabled — records are saved to the dataset and also POSTed to your URL.',
    webhookFailed: 'Webhook delivery failed',
    spendingLimit: 'Spending limit for this run reached — finished gracefully.',

    // Optional contact enrichment (outcomes only).
    enrichmentEnabled:
        'Contact enrichment is on — resolving each venue\u2019s own website, phone number and email addresses. This adds a little extra time per venue.',
    enrichmentUnavailable:
        'Contact details could not be resolved for some venues — those records were saved without them.',
    enrichmentComplete: (counts: {
        matched: number;
        withWebsite: number;
        withPhone: number;
        withEmail: number;
    }) =>
        `Enrichment finished: ${counts.matched} venue(s) resolved with contact details ` +
        `(${counts.withWebsite} with a website, ${counts.withPhone} with a phone number, ${counts.withEmail} with an email).`,
    enrichmentNoneMatched:
        'No venue could be confidently matched for contact details — every record was saved unchanged.',

    // Fixed, safe failure sentences (never contain URLs, hosts or parameters).
    failureTimeout: 'This took too long and timed out — please retry.',
    failureNetwork: 'A network problem interrupted collection — please retry.',
    failureBusy: 'The data source is busy right now — please retry in a moment.',
    failureUnavailable: 'The data source is temporarily unavailable — please retry.',
    failureGeneric: 'A temporary problem interrupted collection — please retry.',
} as const;

/**
 * Single choke point that turns any thrown error into one fixed user-facing
 * sentence. Never return the error itself, its message, or any part of it.
 */
export function describeFailure(error: unknown): string {
    const raw = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (/timeout|timed out|deadline|etimedout|aborted/.test(raw)) return LogMessages.failureTimeout;
    if (/network|socket|econn|enotfound|eai_again|econnrefused|econnreset|tunnel|proxy|tls|dns/.test(raw)) {
        return LogMessages.failureNetwork;
    }
    if (/busy|rate|429|throttl/.test(raw)) return LogMessages.failureBusy;
    if (/unavailable|blocked|forbidden|403|401/.test(raw)) return LogMessages.failureUnavailable;
    return LogMessages.failureGeneric;
}
