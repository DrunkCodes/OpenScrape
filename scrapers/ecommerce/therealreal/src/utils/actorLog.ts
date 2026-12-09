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
    searchLimited: (keyword: string, available: number, requested: number) =>
        `"${keyword}": only ${available} listing(s) match the current filters (you asked for ${requested}) — collecting everything that matches`,

    sessionReady: 'Catalog session ready',
    sessionFailed:
        'Could not open a live data session right now — nothing was collected. Please rerun in a moment.',
    runFailed:
        'The run could not finish — no records were exported. Please rerun in a moment.',
    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) => `Listing Search: "${keyword}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number, total: number) =>
        `Search page ${page}: ${found} listing(s) (${total} matching in this marketplace)`,
    searchNoResults: (keyword: string) => `No listings matched "${keyword}" with the current filters`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchFailed: (keyword: string) =>
        `Temporary network issue while searching "${keyword}" — results already collected were kept`,
    searchDone: (count: number) => `Listing Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Listing Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full listing details`,
    enrichFailed: (id: string) =>
        `Temporary network issue while fetching full details for listing ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} listing(s)`,

    detailsStart: (n: number) => `Listing Details: ${n} listing(s)`,
    detailsSkip: 'Listing Details is on but no listings were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching listing: ${target}`,
    detailsDone: (n: number) => `Listing Details saved ${n} record(s)`,

    closetStart: (brand: string, max: number) => `Designer Inventory: ${brand} (max ${max})`,
    closetSkip: 'Designer Inventory is on but no designers were provided — skipped',
    closetNotFound: (brand: string) => `Designer not found: ${brand}`,
    closetFailed: (brand: string) => `Temporary network issue while loading inventory for: ${brand}`,
    closetUserDone: (brand: string, n: number) => `${brand}: saved ${n} inventory listing(s)`,
    closetDone: (n: number) => `Designer Inventory saved ${n} total`,

    sellerProfileStart: (brand: string) => `Designer Profile: ${brand}`,
    sellerProfileSkip: 'Designer Profile is on but no designers were provided — skipped',
    sellerProfileFailed: (brand: string) => `Could not load designer profile: ${brand}`,
    sellerProfileDone: (n: number) => `Designer Profile saved ${n} profile(s)`,

    soldStart: (scope: string, max: number) => `Sold Comps: ${scope} (max ${max})`,
    soldSkip: 'Sold Comps is on but no keywords or designers were provided — skipped',
    soldNotFound: (scope: string) => `No sold listings found for: ${scope}`,
    soldFailed: (scope: string) => `Temporary network issue while loading sold listings for: ${scope}`,
    soldPage: (scope: string, page: number, n: number) => `${scope} page ${page}: ${n} sold`,
    soldUserDone: (scope: string, n: number) => `${scope}: saved ${n} sold item(s)`,
    soldDone: (n: number) => `Sold Comps saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
