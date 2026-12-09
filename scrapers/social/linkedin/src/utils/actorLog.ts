/** User-facing log messages — no scraping implementation details. */

export function logSearchProgress(message: string): string {
    return message;
}

export const LogMessages = {
    searchFallback: 'Search: optimizing discovery path for reliability…',
    searchRateLimit: 'Search: temporary rate limit — retrying with alternate path…',
    searchExpand: (found: number, target: number) => `Search: expanding coverage (${found}/${target} found)…`,
    searchComplete: (query: string, found: number, target: number, ms: number) =>
        `Search "${query}": ${found}/${target} results (${Math.round(ms / 1000)}s)`,
    companyDiscovery: (query: string, count: number) => `Company search "${query}": ${count} result(s) found`,
    requestRetry: 'Request throttled — retrying…',
    sessionRefresh: 'Refreshing session — retrying…',
    profileLimited: (handle: string) => `Profile ${handle}: limited profile data`,
    profileFailed: (handle: string) => `Profile ${handle}: could not be loaded`,
    profileExtended: (handle: string) => `Profile ${handle}: extended fields loaded`,
    companyLimited: (handle: string) => `Company ${handle}: limited company data`,
    companyFailed: (handle: string) => `Company ${handle}: could not be loaded`,
    companyExtended: (handle: string) => `Company ${handle}: extended fields loaded`,
    postUnavailable: (url: string) => `Post unavailable: ${url}`,
    postsLoading: (handle: string) => `Posts: loading feed for ${handle}`,
} as const;
