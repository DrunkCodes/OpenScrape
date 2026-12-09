export const LogMessages = {
    requestRetry: 'Busy — retrying shortly…',
    searchPage: (query: string, page: number, found: number) =>
        `Search "${query}": page ${page} (${found} results)`,
    searchComplete: (query: string, found: number, target: number) =>
        `Search "${query}": ${found}/${target} results`,
    nearbyComplete: (category: string, found: number, target: number) =>
        `Nearby "${category}": ${found}/${target} results`,
    placeFailed: (label: string) => `Could not load place: ${label}`,
    placeLoaded: (title: string) => `Place saved: ${title}`,
    reviewsLoaded: (title: string, count: number) => `Reviews saved for ${title}: ${count}`,
    reviewsEmpty: (title: string) => `No reviews available for ${title}`,
    extendedDetailsFailed: (title: string) => `Extra details unavailable for ${title}`,
    emailDiscoveryFailed: (title: string) => `Email discovery failed for ${title}`,
    searchReviewsDisabled:
        'Search-time review text is disabled for reliability. Rating is still included on each place row.',
    reviewsFeatureDisabled:
        'Review text scraping is disabled. Each place row still includes star rating from Google Maps.',
    extendedDetailsDisabled:
        'Extended details are disabled for speed. Search results still include rating, address, phone, and website when Google lists them.',
} as const;