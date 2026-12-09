/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Catalog session ready',
    maxItems: (n: number) => `Max items for this run: ${n}`,

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (category: string, location: string, target: number) =>
        `Pro Search: "${category}" in "${location}" — up to ${target} pro(s)`,
    searchResolved: (category: string) => `Category resolved: ${category}`,
    searchPageFound: (found: number) => `Pro list ready — ${found} pro(s) found`,
    searchNoResults: (category: string, location: string) =>
        `No pros were found for "${category}" in "${location}"`,
    searchCategoryMissing: (category: string) => `No matching category was found for "${category}"`,
    searchLocationMissing: (location: string) => `Location not recognised: "${location}"`,
    searchRelated: (category: string) => `Widening the search to related category: ${category}`,
    searchDone: (n: number) => `Pro Search saved ${n} record(s)`,
    searchSkipNoTasks: 'Pro Search is on but no search tasks were provided — skipped',

    enrichStart: (n: number) => `Enriching ${n} pro(s) with full lead details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching details for pro ${id} — card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} pro(s)`,

    detailsStart: (n: number) => `Pro Details: ${n} link(s)`,
    detailsSkip: 'Pro Details is on but no pro links were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching: ${target}`,
    detailsDone: (n: number) => `Pro Details saved ${n} record(s)`,

    reviewsStart: (n: number) => `Reviews: ${n} pro(s)`,
    reviewsSkip: 'Reviews is on but no pro links were provided — skipped',
    reviewsNone: 'No published reviews were available for one pro',
    reviewsDone: (n: number) => `Reviews saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
