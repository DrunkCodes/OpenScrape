/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    leadDetailsOn: (n: number) =>
        `Lead details: enriching ${n} business(es) with website, email, phone, and social profiles where publicly available.`,
    leadDetailsOff: 'Lead details: off — cards are exported from the search page fields only.',

    spendingLimitReached: 'Charge limit for this run reached — no further results can be delivered.',

    taskStart: (category: string, location: string, target: number) =>
        `Search: "${category}" in ${location} — up to ${target} business(es)`,
    taskPage: (page: number, found: number, fresh: number, queued: number) =>
        `Page ${page}: ${found} business(es), ${fresh} new (${queued} queued)`,
    taskNoMore: (page: number) => `Page ${page}: no more results`,
    taskNoSection: (category: string, location: string) =>
        `No pro directory for "${category}" in ${location}. Trying the trade categories Angi publishes for that city…`,
    taskEmpty: (category: string, location: string) => `No businesses found for "${category}" in ${location}.`,
    taskSplitMetro: (location: string) =>
        `Angi does not publish a combined page for ${location}. Try the specific area or borough (e.g. "Manhattan, NY").`,

    profileFailed: (name: string) => `Temporary issue while opening ${name}'s profile — the search card is still saved.`,
    reviewsFailed: (name: string) => `Temporary issue while reading reviews for ${name}.`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeInvalid: (url: string) => `Skipped (not a supported profile link): ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while reading: ${url}`,
    scrapeMissing: (url: string) => `No business found for: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    categoryResolved: (keyword: string, category: string) => `Matched "${keyword}" to the "${category}" trade.`,
    categoryFallback: (keyword: string) => `No close trade match for "${keyword}" — searching the directory with it directly.`,

    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,
    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
