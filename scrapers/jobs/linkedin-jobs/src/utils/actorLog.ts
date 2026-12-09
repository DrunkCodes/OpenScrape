/** User-facing log messages — no implementation details. */

export const LogMessages = {
    requestRetry: 'Temporary slowdown — retrying…',
    sessionRefresh: 'Refreshing connection — retrying…',
    runStart: (queryCount: number, location: string) =>
        `Starting job search — ${queryCount} keyword(s), location: ${location}`,
    jobSearchStart: (query: string, location: string, target: number) =>
        `Searching "${query || 'all jobs'}" in ${location} (up to ${target} results)…`,
    jobSearchComplete: (query: string, found: number) =>
        `"${query || 'all jobs'}": ${found} job(s) collected`,
    jobRunComplete: (total: number) => `Run complete — ${total} job(s) in your dataset`,
    jobSearchPaused: 'Search paused — could not load more results for this query',
    jobListingUnavailable: (title: string | null) =>
        `Listing unavailable${title ? ` (${title})` : ''} — saved summary only`,
} as const;