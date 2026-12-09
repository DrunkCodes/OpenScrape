/** User-facing log messages — no implementation details. */

export const LogMessages = {
    searchFallback: 'Search: adjusting strategy for better results…',
    searchRateLimit: 'Search: busy right now — retrying shortly…',
    searchExpand: (found: number, target: number) => `Search: widening coverage (${found}/${target} found)…`,
    searchComplete: (query: string, found: number, target: number, ms: number) =>
        `Search "${query}": ${found}/${target} results (${Math.round(ms / 1000)}s)`,
    requestRetry: 'Request delayed — retrying…',
    sessionRefresh: 'Reconnecting — retrying…',
    profileFailed: (handle: string) => `Profile ${handle}: could not be loaded`,
    postUnavailable: (url: string) => `Post unavailable: ${url}`,
    postFailed: (ref: string) => `Post could not be loaded: ${ref}`,
    postsLoading: (handle: string) => `Posts: loading recent activity for ${handle}`,
    postsFeedCount: (handle: string, count: number) => `Posts ${handle}: ${count} post(s) found`,
    postsPushed: (handle: string, count: number) => `Posts ${handle}: ${count} post(s) saved`,
    postsTotal: (count: number) => `Posts total: ${count} record(s)`,
    searchStart: (query: string, location?: string) =>
        `Search: "${query}"${location ? ` @ ${location}` : ''}`,
    searchSaved: (query: string, saved: number, found: number) =>
        `Search "${query}": ${saved} record(s) saved (${found} found)`,
    searchTotal: (count: number) => `Search total: ${count} record(s)`,
    searchNoKeywords: 'Keyword search selected but no keywords provided — skipping',
    searchUnavailable: 'Search temporarily unavailable — continuing with other sources',
    runMode: (mode: string) => `Mode: ${mode}`,
} as const;