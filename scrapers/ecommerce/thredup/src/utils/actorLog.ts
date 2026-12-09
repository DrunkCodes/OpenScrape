/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    runLimit: (n: number) => `Run limit: up to ${n} record(s) will be exported this run`,
    volumeProjection: (projected: number, keywords: number, perKeyword: number) =>
        `Projected output: ${projected} record(s) — ${keywords} keyword(s) x up to ${perKeyword}, bounded by the run limit and by how many listings actually exist`,
    volumePerKeyword: (keyword: string, available: number, willCollect: number) =>
        `"${keyword}": ${available} listing(s) available, collecting ${willCollect}`,
    narrowingActive: (labels: readonly string[]) =>
        `Narrowing active (${labels.join(', ')}) — these reduce how many listings exist, so your output is capped by the availability above`,
    noNarrowing: 'No narrowing filters active — every matching listing is available, so output follows the requested count',

    labelsActive: (labels: readonly string[]) =>
        `Grading labels active (${labels.join(', ')}) — labels tag each listing and never remove it, so the output count is unchanged`,
    luxuryScope: (keyword: string, luxury: number, available: number) =>
        `"${keyword}": ${luxury} of ${available} matching listing(s) are in the luxury group`
        + `${available > 0 ? ` (about ${Math.round((luxury / available) * 1000) / 10}% of all matching listings)` : ''}`
        + ' — they are tagged, not filtered out',
    luxuryTagReady: (keyword: string, tagged: number) =>
        `"${keyword}": luxury tagging ready for ${tagged} listing(s) before the first record is saved`,
    luxuryTagSummary: (keyword: string, tagged: number, collected: number) =>
        `"${keyword}": ${tagged} of ${collected} saved listing(s) carry the luxury tag`,
    luxuryTagFailed: (keyword: string) =>
        `Temporary network issue while applying luxury tags to "${keyword}" — every listing is still saved, luxury tags are left blank`,
    searchLimited: (keyword: string, available: number, requested: number) =>
        `"${keyword}": only ${available} listing(s) match the current filters (you asked for ${requested}) — collecting everything that matches`,
    searchDrained: (keyword: string, collected: number) =>
        `"${keyword}": reached the deepest page with ${collected} unique listing(s) — increase keywords or relax filters to go further`,

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) => `Listing Search: "${keyword}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number, total: number) =>
        `Search page ${page}: ${found} listing(s) (${total} matching in this marketplace)`,
    searchNoResults: (keyword: string) => `No listings matched "${keyword}" with the current filters`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchFailed: (keyword: string) => `Temporary network issue while searching "${keyword}" — results already collected were kept`,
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

    closetStart: (shop: string, max: number) => `Seller Shop Listings: ${shop} (max ${max})`,
    closetSkip: 'Seller Shop Listings is on but no seller shop ids were provided — skipped',
    closetNotFound: (shop: string) => `Seller shop not found: ${shop}`,
    closetFailed: (shop: string) => `Temporary network issue while loading seller shop: ${shop}`,
    closetUserDone: (shop: string, n: number) => `${shop}: saved ${n} shop listing(s)`,
    closetDone: (n: number) => `Seller Shop Listings saved ${n} total`,

    sellerProfileStart: (shop: string) => `Seller Profile: ${shop}`,
    sellerProfileSkip: 'Seller Profile is on but no seller shop ids were provided — skipped',
    sellerProfileFailed: (shop: string) => `Could not load shop profile: ${shop}`,
    sellerProfileDone: (n: number) => `Seller Profile saved ${n} profile(s)`,

    soldStart: (shop: string, max: number) => `Sold Comps: ${shop} (max ${max})`,
    soldSkip: 'Sold Comps is on but no seller shop ids were provided — skipped',
    soldNotFound: (shop: string) => `Seller shop not found: ${shop}`,
    soldFailed: (shop: string) => `Temporary network issue while loading completed listings for: ${shop}`,
    soldArchiveEmpty: (shop: string) => `${shop}: no completed listings are published for this shop`,
    soldUserDone: (shop: string, n: number) => `${shop}: saved ${n} completed listing(s)`,
    soldDone: (n: number) => `Sold Comps saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
