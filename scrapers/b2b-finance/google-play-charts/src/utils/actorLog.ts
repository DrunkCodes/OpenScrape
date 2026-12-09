/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string, language: string) => `Region: ${country} (${language})`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Catalog session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (query: string, target: number) => `App Search: "${query}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} app(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `App Search saved ${count} record(s)`,
    searchSkipNoQueries: 'App Search is on but no queries were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full app details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for app ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} app(s)`,

    chartsStart: (collection: string, target: number) => `Top Charts [${collection}] — up to ${target} app(s)`,
    chartsSkip: 'Top Charts is on but no chart collections were selected — skipped',
    chartsNoMore: (collection: string) => `Top Charts [${collection}]: no more results`,
    chartsDone: (count: number) => `Top Charts saved ${count} record(s)`,

    detailsStart: (n: number) => `App Details: ${n} app(s)`,
    detailsSkip: 'App Details is on but no apps were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching app: ${target}`,
    detailsDone: (n: number) => `App Details saved ${n} record(s)`,

    developerStart: (dev: string, max: number) => `Developer Apps: ${dev} (max ${max})`,
    developerSkip: 'Developer Apps is on but no developers were provided — skipped',
    developerNotFound: (dev: string) => `Developer not found: ${dev}`,
    developerDone: (n: number) => `Developer Apps saved ${n} total`,

    similarStart: (id: string, max: number) => `Similar Apps: ${id} (max ${max})`,
    similarSkip: 'Similar Apps is on but no apps were provided — skipped',
    similarDone: (n: number) => `Similar Apps saved ${n} total`,

    reviewsStart: (id: string, max: number) => `Reviews: ${id} (max ${max})`,
    reviewsSkip: 'Reviews is on but no apps were provided — skipped',
    reviewsDone: (n: number) => `Reviews saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
