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

    searchStart: (keyword: string, target: number) => `Job Search: "${keyword}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} job(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Job Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Job Search is on but no keywords were provided — skipped',
    searchNoResults: (keyword: string) => `No live jobs found for: "${keyword}"`,
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full job details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for job ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} job(s)`,

    detailsStart: (n: number) => `Job Details: ${n} job(s)`,
    detailsSkip: 'Job Details is on but no jobs were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching job: ${target}`,
    detailsDone: (n: number) => `Job Details saved ${n} record(s)`,

    companyStart: (name: string, max: number) => `Company Jobs: "${name}" (max ${max})`,
    companySkip: 'Company Jobs is on but no company names were provided — skipped',
    companyNotFound: (name: string) => `No live jobs found for company: "${name}"`,
    companyDone: (n: number) => `Company Jobs saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
