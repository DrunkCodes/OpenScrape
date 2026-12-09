/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (currency: string) => `Currency: ${currency}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Market session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    topStart: (target: number, currency: string) => `Top Coins: up to ${target} coin(s) in ${currency}`,
    topPage: (page: number, found: number) => `Market page ${page}: ${found} coin(s)`,
    topNoMore: (page: number) => `Market page ${page}: no more results`,
    topDone: (count: number) => `Top Coins saved ${count} record(s)`,
    enrichStart: (n: number) => `Enriching ${n} coin(s) with full details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for ${id} — market card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} coin(s)`,

    searchStart: (query: string, target: number) => `Coin Search: "${query}" — up to ${target} result(s)`,
    searchDone: (count: number) => `Coin Search saved ${count} record(s)`,
    searchSkipNoQueries: 'Coin Search is on but no queries were provided — skipped',

    detailsStart: (n: number) => `Coin Details: ${n} coin(s)`,
    detailsSkip: 'Coin Details is on but no coins were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching coin: ${target}`,
    detailsDone: (n: number) => `Coin Details saved ${n} record(s)`,

    trendingStart: 'Trending: collecting trending coins',
    trendingDone: (n: number) => `Trending saved ${n} record(s)`,

    exchangesStart: (max: number) => `Exchanges: up to ${max} exchange(s)`,
    exchangesDone: (n: number) => `Exchanges saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
