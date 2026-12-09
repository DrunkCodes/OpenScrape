/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (region: string) => `Market region: ${region}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Directory session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (label: string, target: number) => `Business Search: ${label} — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} business(es)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Business Search saved ${count} record(s)`,
    searchSkipNoTasks: 'Business Search is on but no search tasks were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full business profiles`,
    enrichFailed: (name: string) => `Temporary network issue while fetching the full profile for ${name} — search card saved`,
    enrichDone: (n: number) => `Full profiles merged into ${n} business row(s)`,
    emailDiscoveryFailed: (name: string) => `Could not read email addresses from the website for ${name} — business saved without them`,
    emailsDiscovered: (n: number) => `Website email discovery added address(es) to ${n} business row(s)`,

    detailsStart: (n: number) => `Business Details: ${n} profile URL(s)`,
    detailsSkip: 'Business Details is on but no profile URLs were provided — skipped',
    detailsMissing: (target: string) => `No business profile found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while loading profile: ${target}`,
    detailsDone: (n: number) => `Business Details saved ${n} record(s)`,

    reviewsStart: (n: number) => `Reviews & Complaints: ${n} profile URL(s)`,
    reviewsSkip: 'Reviews & Complaints is on but no profile URLs were provided — skipped',
    reviewsFailed: (target: string) => `Temporary network issue while loading reviews for: ${target}`,
    reviewsDone: (n: number) => `Reviews & Complaints saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
