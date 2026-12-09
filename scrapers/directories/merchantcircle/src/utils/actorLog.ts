/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Catalog session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, location: string, target: number) => `Business Search: "${keyword}" near "${location}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} business(es)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Business Search saved ${count} record(s)`,
    searchSkipNoTasks: 'Business Search is on but no keyword + location tasks were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full lead details`,
    emailStart: (n: number) => `Discovering emails from ${n} business website(s)`,
    emailDone: (n: number) => `Found ${n} business email(s)`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for business ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} business(es)`,

    detailsStart: (n: number) => `Business Details: ${n} business(es)`,
    detailsSkip: 'Business Details is on but no business URLs were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching business: ${target}`,
    detailsDone: (n: number) => `Business Details saved ${n} record(s)`,

    reviewsStart: (n: number) => `Reviews: ${n} business(es)`,
    reviewsSkip: 'Reviews is on but no business URLs were provided — skipped',
    reviewsMissing: (target: string) => `No reviews found for: ${target}`,
    reviewsFailed: (target: string) => `Temporary network issue while fetching reviews: ${target}`,
    reviewsDone: (n: number) => `Reviews saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
