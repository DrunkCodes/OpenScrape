/** User-facing log strings — no internal collection details. */
export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) => `Listing Search: "${keyword}", target ${target}`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} listing(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Merging full details into ${n} search result(s)`,
    enrichFailed: (id: string) => `Could not load full details for listing ${id}`,
    enrichDone: (n: number) => `Full details merged into ${n} listing(s)`,
    soldSearchStart: (keyword: string, target: number) => `Sold comps: "${keyword}", target ${target}`,

    detailsStart: (n: number) => `Listing Details: ${n} item(s)`,
    detailsSkip: 'Listing Details is on but no listings were provided — skipped',
    detailsMissing: (target: string) => `No data found for ${target}`,
    detailsFailed: (target: string) => `Could not load listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} product(s)`,

    closetStart: (user: string, max: number) => `Closet Listings: @${user} (max ${max})`,
    closetSkip: 'Closet Listings is on but no usernames were provided — skipped',
    closetPage: (user: string, page: number, n: number) => `@${user} page ${page}: ${n} listing(s)`,
    closetUserDone: (user: string, n: number) => `@${user}: saved ${n} listing(s)`,
    closetDone: (n: number) => `Closet Listings saved ${n} total`,

    sellerProfileStart: (user: string) => `Seller Profile: @${user}`,
    sellerProfileSkip: 'Seller Profile is on but no usernames were provided — skipped',
    sellerNotFound: (user: string) => `Seller not found: @${user}`,
    sellerProfileFailed: (user: string) => `Could not load profile: @${user}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (user: string, max: number) => `Sold comps: @${user} (max ${max})`,
    soldSkip: 'Sold comps is on but no sellers or keywords were provided — skipped',
    soldPage: (user: string, page: number, hits: number, total: number) =>
        `@${user} page ${page}: ${hits} sold (running total ${total})`,
    soldNone: (user: string) => `@${user}: no sold items found in this scan`,
    soldUserDone: (user: string, n: number) => `@${user}: saved ${n} sold item(s)`,
    soldDone: (n: number) => `Sold comps saved ${n} total`,

    scrapeStart: (url: string) => `Scrape By URL: ${url}`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeUnknown: (url: string) => `Unsupported Grailed URL: ${url}`,
    scrapeFailed: (url: string) => `Could not process URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
