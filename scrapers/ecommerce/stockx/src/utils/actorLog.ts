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
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} product(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchKwDone: (keyword: string, count: number) => `Listing Search: "${keyword}" — ${count} record(s)`,
    searchFailed: (keyword: string) => `Temporary network issue while searching "${keyword}"`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full product details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for product ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} product(s)`,

    detailsStart: (n: number) => `Listing Details: ${n} product(s)`,
    detailsSkip: 'Listing Details is on but no products were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching product: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    sellerListingsStart: (user: string, max: number) => `Seller Listings: ${user} (max ${max})`,
    sellerListingsSkip: 'Seller Listings is on but no usernames were provided — skipped',
    sellerListingsNotFound: (user: string) => `Seller not found: ${user}`,
    sellerListingsPage: (user: string, page: number, n: number) => `${user} page ${page}: ${n} listing(s)`,
    sellerListingsUserDone: (user: string, n: number) => `${user}: saved ${n} listing(s)`,
    sellerListingsDone: (n: number) => `Seller Listings saved ${n} total`,

    sellerProfileStart: (user: string) => `Seller Profile: ${user}`,
    sellerProfileSkip: 'Seller Profile is on but no usernames were provided — skipped',
    sellerProfileFailed: (user: string) => `Could not load profile: ${user}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (user: string, max: number) => `Sold Comps: ${user} (max ${max})`,
    soldSkip: 'Sold Comps is on but no usernames were provided — skipped',
    soldNotFound: (user: string) => `No market comps found for: ${user}`,
    soldPage: (user: string, page: number, n: number) => `${user} page ${page}: ${n} sold`,
    soldUserDone: (user: string, n: number) => `${user}: saved ${n} sold item(s)`,
    soldDone: (n: number) => `Sold Comps saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
