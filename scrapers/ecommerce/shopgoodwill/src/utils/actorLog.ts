/** User-facing log strings — no internal collection details. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) =>
        `Listing Search: "${keyword}", target ${target}`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} listing(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchNoMatches: (keyword: string) =>
        `No matching listings found for "${keyword}" — trying a shorter phrase…`,
    searchFallback: (original: string, reduced: string) =>
        `Keyword "${original}" delivered via fallback phrase "${reduced}"`,
    emptyPageRetry: (page: number) => `Page ${page} came back empty — retrying…`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Merging full details into ${n} search result(s)`,
    enrichFailed: (id: string) => `Could not load full details for listing ${id}`,
    enrichDone: (n: number) => `Full details merged into ${n} listing(s)`,

    detailsStart: (n: number) => `Listing Details: ${n} listing(s)`,
    detailsSkip: 'Listing Details is on but no listings were provided — skipped',
    detailsMissing: (target: string) => `No data found for ${target}`,
    detailsFailed: (target: string) => `Could not load listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} product(s)`,

    closetStart: (seller: string, max: number) => `Closet Listings: ${seller} (max ${max})`,
    closetSkip: 'Closet Listings is on but no seller IDs were provided — skipped',
    closetPage: (seller: string, page: number, n: number) =>
        `${seller} page ${page}: ${n} listing(s)`,
    closetEmpty: (seller: string, page: number) => `${seller} page ${page}: no listings`,
    closetSellerDone: (seller: string, n: number) => `${seller}: saved ${n} listing(s)`,
    closetDone: (n: number) => `Closet Listings saved ${n} total`,

    sellerProfileStart: (seller: string) => `Seller Profile: ${seller}`,
    sellerProfileSkip: 'Seller Profile is on but no seller IDs were provided — skipped',
    sellerProfileFailed: (seller: string) => `Could not load profile: ${seller}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (max: number, days: number) => `Sold Comps: up to ${max} completed listing(s), last ${days} day(s)`,
    soldKeyword: (kw: string) => `Sold Comps keyword: "${kw}"`,
    soldSkip: 'Sold Comps is on but no sellers or keywords were provided — skipped',
    soldPage: (page: number, hits: number, total: number) =>
        `Sold comps page ${page}: ${hits} item(s) (running total ${total})`,
    soldEmptyPage: (page: number) => `Sold comps page ${page}: empty`,
    soldNone: 'No sold items found for this scan',
    soldDone: (n: number) => `Sold Comps saved ${n} total`,

    scrapeStart: (url: string) => `Scrape By URL: ${url}`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeSellerMissing: (url: string) => `Seller not found for URL: ${url}`,
    scrapeUnknown: (url: string) => `Unsupported ShopGoodwill URL: ${url}`,
    scrapeFailed: (url: string) => `Could not process URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    retryBusy: 'Busy — retrying shortly…',
    requestError: 'Request failed — retrying…',
    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
