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

    searchStart: (keyword: string, target: number) => `Category Search: "${keyword}" — up to ${target} result(s)`,
    searchPage: (found: number) => `Search found ${found} result(s)`,
    searchNoMore: () => 'Search: no more results',
    searchDone: (count: number) => `Category Search saved ${count} record(s)`,
    searchSkipNoTasks: 'Category Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full review details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} result(s)`,

    detailsStart: (n: number) => `Category Details: ${n} categor(ies)`,
    detailsSkip: 'Category Details is on but no category URLs were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching category: ${target}`,
    detailsDone: (n: number) => `Category Details saved ${n} record(s)`,

    reviewsStart: (n: number) => `Reviews: ${n} review(s)`,
    reviewsSkip: 'Reviews is on but no review URLs were provided — skipped',
    reviewsMissing: (target: string) => `No review found for: ${target}`,
    reviewsFailed: (target: string) => `Temporary network issue while fetching review: ${target}`,
    reviewsDone: (n: number) => `Reviews saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
