/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (region: string) => `Region: ${region}`,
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
    searchPageLimit: (found: number) => `This marketplace page listed ${found} result(s) — continuing with what was found`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    searchEmptyArea: 'No listings matched in this area — try a wider distance, another keyword, or a different target location',
    searchTargetArea: (zip: string, radius: string) => `Target area: ZIP ${zip} — searching within ${radius} miles of it`,
    searchAreaConfirmed: (area: string) => `Target area resolved: ${area}`,
    searchAreaSearching: (zip: string) => `Searching ZIP ${zip} directly (area name unavailable right now)`,
    searchUnavailable: 'Search is temporarily unavailable from this location — try again in a moment',
    searchFailed: 'Temporary network issue while collecting search results',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full listing details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for listing ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} listing(s)`,

    detailsStart: (n: number) => `Listing Details: ${n} listing(s)`,
    detailsSkip: 'Listing Details is on but no listings were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    sellerListingsStart: (seller: string, max: number) => `Seller Listings: seller ${seller} (max ${max})`,
    sellerListingsSkip: 'Seller Listings is on but no seller IDs were provided — skipped',
    sellerListingsNotFound: (seller: string) => `Seller not found: ${seller}`,
    sellerListingsPage: (seller: string, n: number) => `Seller ${seller}: ${n} listing(s)`,
    sellerListingsUserDone: (seller: string, n: number) => `Seller ${seller}: saved ${n} listing(s)`,
    sellerListingsDone: (n: number) => `Seller Listings saved ${n} total`,

    sellerProfileStart: (seller: string) => `Seller Profile: seller ${seller}`,
    sellerProfileSkip: 'Seller Profile is on but no seller IDs were provided — skipped',
    sellerProfileFailed: (seller: string) => `Could not load profile: seller ${seller}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (seller: string, max: number) => `Sold Comps: seller ${seller} (max ${max})`,
    soldSkip: 'Sold Comps is on but no seller IDs or listing URLs were provided — skipped',
    soldPage: (seller: string, n: number) => `Seller ${seller}: ${n} sold item(s) found`,
    soldNoneFound: (seller: string) => `Seller ${seller}: no sold items available right now`,
    soldUserDone: (seller: string, n: number) => `Seller ${seller}: saved ${n} sold item(s)`,
    soldDone: (n: number) => `Sold Comps saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
