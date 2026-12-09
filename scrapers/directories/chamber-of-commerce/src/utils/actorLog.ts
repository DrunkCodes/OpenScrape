/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel detail lookups: up to ${n} at a time`,
    sessionReady: 'Session ready',

    spendingLimitReached: 'Charge limit for this run reached — no further results can be delivered.',
    chargeLimitDetail: (maxUsd: number) =>
        `This run's maximum cost is $${maxUsd.toFixed(2)} — raise it for this run to collect more results.`,
    spendingLimitExit: 'Charge limit for this run reached — finished gracefully.',
    saveFailed: 'Results could not be saved — stopping the run before doing more work.',
    saveFailureDetail: (detail: string) => `Storage error: ${detail}`,
    saveFailedExit: (detail: string) =>
        `Results could not be saved (${detail}) — the run stopped rather than losing data. Retry the run.`,
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, location: string, target: number) =>
        `Search: "${keyword}" in "${location}" — up to ${target} business(es)`,
    searchCategory: (category: string) => `Category: ${category}`,
    searchCityWide: (location: string) =>
        `No exact category match — collecting all businesses in ${location} instead. Add a more specific keyword for a tighter list.`,
    searchPage: (page: number, found: number) => `Catalog page ${page}: ${found} business(es)`,
    searchNoMore: (page: number) => `Catalog page ${page}: no more results`,
    searchNoData: (keyword: string, location: string) =>
        `Search: no results available for "${keyword}" in "${location}"`,
    searchDone: (count: number) => `Search saved ${count} record(s)`,
    searchUnresolved: (keyword: string, location: string) =>
        `No catalog page found for "${keyword}" in "${location}" — check the city/state spelling, or run again if the directory was slow to respond.`,

    detailsStart: (n: number) => `Listing Details: ${n} business(es)`,
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    leadStart: (n: number) => `Enriching ${n} business(es) with lead details`,
    leadFailed: (id: string) => `Temporary network issue while fetching details for ${id} — business card saved`,
    leadDone: (n: number) => `Lead details merged into ${n} business(es)`,

    reviewsDone: (n: number) => `Reviews saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
