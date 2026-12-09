/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    taskPlan: (tasks: number, perTask: number, maxItems: number) =>
        `${tasks} search task(s) — up to ${perTask} place(s) each, ${maxItems} place(s) max in total`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent search tasks`,
    sessionReady: 'Connection ready',

    paywallPaying: 'Paying user — full output.',
    paywallLimited: (max: number) =>
        `Free plan detected — this run is capped at ${max} place(s). Upgrade to a paid Apify plan for unlimited results.`,
    paywallBlocked:
        'This Actor requires a paid Apify plan. Upgrade your plan to access live Foursquare place data.',
    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',

    searchStart: (label: string, index: number, total: number) =>
        `[${index}/${total}] Searching "${label}"…`,
    searchDone: (label: string, found: number) => `Finished "${label}": ${found} place(s) exported.`,
    searchEmpty: (label: string) => `No places found for "${label}".`,
    searchFailed: (label: string, message: string) => `"${label}" encountered an issue: ${message}`,

    nearbyStart: (label: string, index: number, total: number) =>
        `[${index}/${total}] Nearby discovery: "${label}"…`,
    nearbyDone: (label: string, found: number) => `Nearby "${label}": ${found} place(s) exported.`,

    scrapeStart: (n: number) => `Resolving ${n} place link(s)…`,
    scrapeMissing: (target: string) => `No place found for: ${target}`,
    scrapeFailed: (target: string) => `Temporary network issue while processing: ${target}`,
    scrapeDone: (n: number) => `Place links resolved: ${n}`,
    scrapeRejected: (n: number) => `Skipped ${n} entry(ies) that are not Foursquare place links or IDs.`,

    detailsStart: (n: number) => `Adding full place profiles to ${n} place(s)…`,
    detailsFailed: (name: string) =>
        `Temporary network issue while adding details for "${name}" — the place was still saved`,
    detailsDone: (n: number) => `Full profiles added to ${n} place(s)`,
    detailsPremiumUnavailable: (message: string) => message,

    reviewsStart: (n: number) => `Adding reviews and tips to ${n} place(s)…`,
    reviewsDone: (n: number) => `Reviews added to ${n} place(s)`,
    reviewsFailed: (name: string) => `No public reviews available for "${name}"`,

    leadDetailsStart: (n: number) => `Looking up contact details from business websites for ${n} place(s)…`,
    leadDetailsDone: (n: number) => `Contact details added where available (${n} place(s) checked)`,
    leadDetailsFailed: 'Contact lookup could not run this time — every place was still saved.',

    webhookSummary: (ok: number, failed: number) => `Notifications: ${ok} delivered, ${failed} failed.`,
    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',

    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,
    noRecords: 'No place records were exported. Check the keywords, locations and access key, then try again.',
    maxItemsReached: (n: number) => `Reached the max places limit (${n}) — stopping.`,
} as const;

export { safeErrorMessage as toSafeErrorMessage } from './safeLog.js';
