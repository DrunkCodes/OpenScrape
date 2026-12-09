/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    lanesWarming: (n: number) =>
        `Preparing ${n} parallel detail worker(s) in the background — the search starts right away`,
    lanesReady: (n: number) => `Detail workers ready: ${n} dedicated session(s)`,

    spendingLimitReached: 'Charge limit for this run reached — no further results can be delivered.',
    chargeLimitDetail: (maxUsd: number) =>
        `This run's maximum cost is $${maxUsd.toFixed(2)} — raise it for this run to collect more results.`,
    spendingLimitExit: 'Charge limit for this run reached — finished gracefully.',
    saveFailed: 'Results could not be saved — stopping the run before doing more work.',
    saveFailureDetail: (detail: string) => `Storage error: ${detail}`,
    saveFailedExit: (detail: string) =>
        `Results could not be saved (${detail}) — the run stopped rather than losing data. Retry the run.`,
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (what: string, where: string, target: number) =>
        `Search: "${what}" in "${where}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number, total: number | null) =>
        `Results page ${page}: ${found} business(es)` + (total != null ? ` of ${total} available` : ''),
    searchNoMore: (page: number) => `Results page ${page}: no more results`,
    searchUnreachable:
        'Temporary network issue while fetching results — this task returned nothing. Retrying the run is usually enough.',
    searchNoData: (what: string, where: string) =>
        `Search: no results available for "${what}" in "${where}"`,
    searchDone: (count: number) => `Search saved ${count} record(s)`,
    searchSkipped: (target: number) => `Search: skipped — this task's ${target} result(s) were already collected`,

    detailsStart: (n: number) => `Listing Details: ${n} listing(s)`,
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    leadStart: (n: number) => `Enriching ${n} business(es) with lead details`,
    leadFailed: (id: string) => `Temporary network issue while fetching details for ${id} — business card saved`,
    leadDone: (n: number) => `Lead details merged into ${n} business(es)`,

    reviewsStart: (n: number) => `Reviews: collecting public reviews for ${n} business(es)`,
    reviewsDone: (n: number) => `Reviews saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
