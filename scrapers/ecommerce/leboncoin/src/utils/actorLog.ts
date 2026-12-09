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

    searchStart: (keyword: string, target: number) => `Listing Search: "${keyword}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} ad(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchNoData: (keyword: string) => `Listing Search: no results available for "${keyword}"`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full ad details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for ad ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} ad(s)`,

    detailsStart: (n: number) => `Listing Details: ${n} ad(s)`,
    detailsSkip: 'Listing Details is on but no ads were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching ad: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    storeStart: (store: string, max: number) => `Store Inventory: ${store} (max ${max})`,
    storeSkip: 'Store Inventory is on but no stores were provided — skipped',
    storeNotFound: (store: string) => `Store not found: ${store}`,
    storePage: (store: string, page: number, n: number) => `${store} page ${page}: ${n} ad(s)`,
    storeDone: (n: number) => `Store Inventory saved ${n} total`,

    sellerProfileStart: (store: string) => `Seller Profile: ${store}`,
    sellerProfileSkip: 'Seller Profile is on but no stores were provided — skipped',
    sellerProfileFailed: (store: string) => `Could not load profile: ${store}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    priceHistoryStart: (n: number, withBaseline: number) =>
        `Price History: rechecking ${n} watchlist ad(s) (${withBaseline} with a saved price)`,
    priceHistorySkip: 'Price History is on but watchlist and watchlistIds are both empty — skipped',
    priceHistoryChecked: (id: string) => `Watchlist ad ${id}: rechecked`,
    priceHistoryDelisted: (id: string) => `Watchlist ad ${id}: no longer live — flagged delisted`,
    priceHistoryFailed: (id: string) => `Temporary network issue while rechecking ad: ${id}`,
    priceHistoryDone: (n: number) => `Price History saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
    webhookAlertsOnly: (n: number) =>
        `Webhook alert mode: only price changes and delistings are POSTed (${n} unchanged ad(s) stayed quiet)`,
} as const;
