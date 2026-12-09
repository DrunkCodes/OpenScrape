/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Market region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Directory session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (term: string, location: string, target: number) =>
        `Business Search: "${term}" in ${location} — up to ${target} business(es)`,
    searchPage: (term: string, page: number, found: number, total: number | null) =>
        `"${term}" page ${page}: ${found} business(es)${total != null ? ` of ${total}` : ''}`,
    searchNoMore: (term: string, page: number) => `"${term}" page ${page}: no more results`,
    searchBlocked: (term: string, location: string) =>
        `Temporary network issue while fetching search results for "${term}" in ${location} — skipping`,
    searchDone: (count: number) => `Business Search saved ${count} record(s)`,
    searchSkipNoTerms: 'Business Search is on but no search terms were provided — skipped',
    searchSkipNoLocations: 'Business Search is on but no locations were provided — skipped',

    enrichStart: (n: number) => `Enriching ${n} search result(s) with full business details`,
    enrichFailed: (target: string) => `Temporary network issue while fetching details for ${target} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} business(es)`,

    leadStart: (n: number) => `Lead details: collecting public contact info for ${n} business(es)`,
    leadDone: (n: number) => `Lead details added to ${n} business(es)`,
    leadFailed: (target: string) => `No extra contact details found for ${target}`,

    detailsStart: (n: number) => `Business Details: ${n} URL(s)`,
    detailsSkip: 'Business Details is on but no URLs were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching business: ${target}`,
    detailsDone: (n: number) => `Business Details saved ${n} record(s)`,

    reviewsStart: (n: number) => `Reviews & Ratings: ${n} business(es)`,
    reviewsSkip: 'Reviews & Ratings is on but no URLs were provided — skipped',
    reviewsMissing: (target: string) => `No reviews found for: ${target}`,
    reviewsFailed: (target: string) => `Temporary network issue while fetching reviews for: ${target}`,
    reviewsDone: (n: number) => `Reviews & Ratings saved ${n} review(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
