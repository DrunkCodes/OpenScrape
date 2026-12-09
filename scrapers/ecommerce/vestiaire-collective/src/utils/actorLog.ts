/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (keywords: number, details: number) =>
        `Parallel workers: ${keywords} keyword search(es) at a time, up to ${details} listing detail page(s)`,

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) => `Listing Search: "${keyword}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} listing(s)`,
    searchNoMore: (keyword: string) => `Search "${keyword}": no more results`,
    searchNoResults: (keyword: string) => `Search "${keyword}": no listings returned — re-run this keyword if you expected results`,
    searchThrottled: (keyword: string) => `Search "${keyword}": the results page did not load cleanly — retrying on a fresh route`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full listing details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for listing ${id} — search card saved`,
    enrichProgress: (done: number, total: number) => `Full details: ${done}/${total} listing(s) fetched`,
    enrichHeartbeat: (done: number, total: number) =>
        `Still fetching full details — ${done}/${total} done, ${total - done} in progress`,
    enrichDone: (n: number) => `Full details merged into ${n} listing(s)`,

    detailsStart: (n: number) => `Listing Details: ${n} listing(s)`,
    detailsSkip: 'Listing Details is on but no listings were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    closetStart: (user: string, max: number) => `Seller Inventory: @${user} (max ${max})`,
    closetSkip: 'Seller Inventory is on but no sellers were provided — skipped',
    closetNotFound: (user: string) => `Seller not found: @${user}`,
    closetPage: (user: string, page: number, n: number) => `@${user} page ${page}: ${n} listing(s)`,
    closetUserDone: (user: string, n: number) => `@${user}: saved ${n} listing(s)`,
    closetDone: (n: number) => `Seller Inventory saved ${n} total`,

    sellerProfileStart: (user: string) => `Seller Profile: @${user}`,
    sellerProfileSkip: 'Seller Profile is on but no sellers were provided — skipped',
    sellerProfileFailed: (user: string) => `Could not load profile: @${user}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (user: string) => `Sell-Through Stats: @${user}`,
    soldSkip: 'Sold Comps is on but no sellers were provided — skipped',
    soldFailed: (user: string) => `Could not load sell-through stats: @${user}`,
    soldDone: (n: number) => `Sold Comps saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
