/** User-facing log strings — no internal collection details. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, country: string, target: number) =>
        `Listing Search: "${keyword}" (${country}), target ${target}`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} listing(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    brandApplied: (brand: string) => `Brand filter applied: ${brand}`,
    brandAsKeyword: (brand: string) => `Using brand in search text: ${brand}`,
    enrichStart: (n: number) => `Merging full details into ${n} search result(s)`,
    enrichFailed: (id: string) => `Could not load full details for listing ${id}`,
    enrichDone: (n: number) => `Full details merged into ${n} listing(s)`,

    detailsStart: (target: string) => `Listing Details: ${target}`,
    detailsSkip: 'Listing Details is on but no listings were provided — skipped',
    detailsMissing: (target: string) => `No data found for ${target}`,
    detailsFailed: (target: string) => `Could not load listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} product(s)`,

    sellerListingsStart: (user: string, max: number) => `Seller Listings: @${user} (max ${max})`,
    sellerListingsSkip: 'Seller Listings is on but no usernames were provided — skipped',
    sellerNotFound: (user: string) => `Seller not found: @${user}`,
    sellerListingsPage: (user: string, page: number, n: number) =>
        `@${user} page ${page}: ${n} listing(s)`,
    sellerListingsEmpty: (user: string, page: number) => `@${user} page ${page}: no listings`,
    sellerListingsUserDone: (user: string, n: number) => `@${user}: saved ${n} listing(s)`,
    sellerListingsDone: (n: number) => `Seller Listings saved ${n} total`,

    sellerProfileStart: (user: string) => `Seller Profile: @${user}`,
    sellerProfileSkip: 'Seller Profile is on but no usernames were provided — skipped',
    sellerProfileFailed: (user: string) => `Could not load profile: @${user}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (user: string, max: number) => `Sold History: @${user} (max ${max})`,
    soldSkip: 'Sold History is on but no usernames were provided — skipped',
    soldPage: (user: string, page: number, hits: number, total: number) =>
        `@${user} page ${page}: ${hits} sold (running total ${total})`,
    soldEmptyPage: (user: string, page: number) => `@${user} page ${page}: empty`,
    soldEarlyStop: (user: string) => `@${user}: finished early (no more sold items nearby)`,
    soldNone: (user: string) => `@${user}: no sold items found in this scan`,
    soldUserDone: (user: string, n: number) => `@${user}: saved ${n} sold item(s)`,
    soldDone: (n: number) => `Sold History saved ${n} total`,

    scrapeStart: (url: string) => `Scrape By URL: ${url}`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeSellerMissing: (url: string) => `Seller not found for URL: ${url}`,
    scrapeUnknown: (url: string) => `Unsupported Depop URL: ${url}`,
    scrapeFailed: (url: string) => `Could not process URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    trendingStart: (category: string, max: number) => `Trending: "${category}" (max ${max})`,
    trendingDone: (n: number) => `Trending saved ${n} listing(s)`,

    paywallPaying: 'Paying user — full output.',
    paywallFreeLimited: (n: number) =>
        `Free plan — up to ${n} result(s) for this run. Upgrade your Apify plan for full output.`,
    paywallFreeBlocked: 'Free plan detected — result collection is disabled for this run.',
    freeTierBlockedExit:
        'This Actor requires a paid Apify plan. Upgrade your plan to access live Depop data.',
    connectionFallback: 'Switching connection routing — retrying',
    catalogReadFailed: 'Could not read results from this page — continuing',
    sellerShopUnavailable: (user: string) =>
        `Shop inventory is not included for @${user} — profile details only`,

    retryBusy: 'Busy — retrying shortly…',
    requestError: 'Request failed — retrying…',
    brandCatalogLoading: 'Preparing brand filters…',
    brandCatalogReady: 'Brand filters ready',
    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
