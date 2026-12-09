/** User-facing log messages — no implementation details. */

export function logSearchProgress(message: string): string {
    return message;
}

export const LogMessages = {
    searchFallback: 'Search: adjusting for best results…',
    searchRateLimit: 'Search: busy — retrying…',
    searchExpand: (found: number, target: number) => `Search: finding more profiles (${found}/${target})…`,
    searchComplete: (query: string, found: number, target: number, ms: number) =>
        `Search "${query}": ${found}/${target} profiles (${Math.round(ms / 1000)}s)`,
    requestRetry: 'Busy — retrying…',
    sessionRefresh: 'Reconnecting — retrying…',
    profileLimited: (handle: string) => `Profile ${handle}: partial data available`,
    profileFailed: (handle: string) => `Profile ${handle}: could not be loaded`,
    profileExtended: (handle: string) => `Profile ${handle}: additional details loaded`,
    contactLookup: (name: string) => `${name}: looking up contact details`,
    contactLookupSkipped: (name: string) => `${name}: contact details unavailable`,
} as const;