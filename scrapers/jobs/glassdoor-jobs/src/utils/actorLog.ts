/** User-facing log messages — no implementation details. */

export const LogMessages = {
    requestRetry: 'Temporary slowdown — retrying…',
    sessionRefresh: 'Refreshing connection — retrying…',
    runStart: (queryCount: number, location: string) =>
        `Starting job search — ${queryCount} keyword(s), location: ${location}`,
    jobSearchStart: (query: string, location: string, target: number) =>
        `Searching "${query || 'all jobs'}" in ${location} (up to ${target} results)…`,
    jobSearchPage: (query: string, page: number, found: number) =>
        `"${query}": page ${page} (${found} jobs)`,
    jobSearchComplete: (query: string, found: number) =>
        `"${query || 'all jobs'}": ${found} job(s) collected`,
    jobRunComplete: (total: number) => `Run complete — ${total} job(s) in your dataset`,
    jobSearchPaused: 'Search paused — could not load more results for this query',
    jobListingUnavailable: (title: string | null) =>
        `Listing unavailable${title ? ` (${title})` : ''} — saved summary only`,
    locationNotFound: (term: string) => `Could not find location "${term}" — skipping this search`,
    urlImportComplete: (total: number) => `Import from URL: ${total} job(s) collected`,
    urlSkipped: 'Skipping URL — not a supported Glassdoor link',
    urlJobNotFound: 'Could not read job from URL — skipping',
    urlLocationNotFound: 'Could not match location for URL — skipping',
    urlUnsupported: 'Unsupported URL format — skipping',
    webhookEnabled: (format: string) =>
        `Webhook enabled (${format}) — records stream to your dataset and are also POSTed to your URL.`,
} as const;