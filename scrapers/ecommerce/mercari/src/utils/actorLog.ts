export const LogMessages = {
    featuresEnabled: (features: string[]) =>
        `Features enabled: ${features.join(', ')}`,
    region: (country: string) =>
        `Market: ${country}`,
    parallelMode: (concurrency: number) =>
        `Parallel concurrency: ${concurrency}`,
    webhookOn: (format: string) =>
        `Real-time alerts active (format: ${format})`,
    webhookFailed: 'Alert delivery failed — continuing without it',
    searchStart: (keyword: string, country: string, max: number) =>
        `Listing Search: "${keyword}" in ${country} — up to ${max} results`,
    searchPage: (page: number, count: number) =>
        `Search page ${page}: ${count} items`,
    searchNoMore: (page: number) =>
        `Search page ${page}: no more results`,
    searchDone: (total: number) =>
        `Listing Search complete — ${total} item(s) total`,
    searchSkipNoKeywords: 'Listing Search skipped — no keywords provided',
    enrichStart: (count: number) =>
        `Enriching ${count} search result(s) with full details…`,
    enrichDone: (count: number) =>
        `Enrichment complete — ${count} item(s) hydrated`,
    enrichFailed: (id: string) =>
        `Full details unavailable for item ${id} — keeping the fast search card`,
    detailsStart: (count: number) =>
        `Listing Details: fetching ${count} item(s)`,
    detailsDone: (count: number) =>
        `Listing Details complete — ${count} item(s)`,
    sellerListingsStart: (sellerId: string, max: number) =>
        `Closet Listings: ${sellerId} — up to ${max} items`,
    sellerListingsDone: (total: number) =>
        `Closet Listings complete — ${total} item(s)`,
    sellerProfileStart: (sellerId: string) =>
        `Seller Profile: ${sellerId}`,
    sellerProfileDone: 'Seller Profile complete',
    soldHistoryStart: (sellerId: string, max: number) =>
        `Sold Comps: ${sellerId} — up to ${max} items`,
    soldHistoryDone: (total: number) =>
        `Sold Comps complete — ${total} item(s)`,
    urlScrapeStart: () =>
        `URL Scrape: processing link`,
    urlScrapeDone: 'URL Scrape complete',
    runComplete: (total: number) =>
        `Run complete — ${total} record(s) pushed`,
    spendingLimitReached: 'Spending limit reached',
    spendingLimitExit: 'Exiting — spending limit reached',
    freeTierCapReached: 'Free tier cap reached — finishing the run gracefully',
    sessionReady: 'Catalog session ready',
};
