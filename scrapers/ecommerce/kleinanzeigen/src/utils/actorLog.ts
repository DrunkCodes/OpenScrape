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
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} listing(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full listing details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for listing ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} listing(s)`,

    detailsStart: (n: number) => `Listing Details: ${n} listing(s)`,
    detailsSkip: 'Listing Details is on but no listings were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    closetStart: (user: string, max: number) => `Closet Listings: seller ${user} (max ${max})`,
    closetSkip: 'Closet Listings is on but no seller IDs were provided — skipped',
    closetNotFound: (user: string) => `Seller not found: ${user}`,
    closetPage: (user: string, page: number, n: number) => `Seller ${user} page ${page}: ${n} listing(s)`,
    closetUserDone: (user: string, n: number) => `Seller ${user}: saved ${n} closet listing(s)`,
    closetDone: (n: number) => `Closet Listings saved ${n} total`,

    sellerProfileStart: (user: string) => `Seller Profile: seller ${user}`,
    sellerProfileSkip: 'Seller Profile is on but no seller IDs were provided — skipped',
    sellerProfileFailed: (user: string) => `Could not load profile: seller ${user}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (user: string, max: number) => `Sold Comps: seller ${user} (max ${max})`,
    soldSkip: 'Sold Comps is on but no seller IDs were provided — skipped',
    soldPage: (user: string, page: number, n: number) => `Seller ${user} page ${page}: ${n} items`,
    soldUserDone: (user: string, n: number) => `Seller ${user}: saved ${n} sold item(s)`,
    soldDone: (n: number) => `Sold Comps saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
