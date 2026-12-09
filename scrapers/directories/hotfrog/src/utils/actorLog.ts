/** User-facing log strings — no collection details, no raw errors. */

export const LogMessages = {
    localRun: 'Local run detected — no platform caps applied.',
    payingUser: 'Paying user — full output.',
    freeTierCapped: (max: number, tier: string) =>
        `Free tier active — results are capped at ${max} this run${tier}. ` +
        `Upgrade to a paid Apify plan to get full, unlimited data.`,
    freeTierBlocked: (tier: string) =>
        `This Actor requires a paid Apify plan${tier}. No data will be exported — ` +
        `free accounts are not allowed to run it. ` +
        `Upgrade your Apify plan to access the data.`,

    enabledFeatures: (features: string[]) => `Enabled features: ${features.join(', ')}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — records are saved to the dataset and also POSTed to your URL.`,
    maxItems: (max: number, enrich: boolean) =>
        `Max items: ${max}` +
        (enrich ? ' — lead details are enabled; every business is exported (adds a little extra time per business).' : ''),

    spendingLimitReached: 'User spending limit reached — stopping further collection to avoid unpaid work.',
    runIncomplete: 'Part of the run could not be completed. Try again shortly.',

    searchStart: (index: number, keyword: string, location: string, max: number, pages: number) =>
        `Task ${index}: "${keyword}" in "${location}" (max ${max}, up to ${pages} pages)`,
    searchPage: (page: number, found: number, fresh: number, queued: number) =>
        `Page ${page}: ${found} found, ${fresh} new (${queued} queued)`,
    searchNoLocation: (location: string) =>
        `Could not resolve "${location}" — include city and state (e.g. "Austin, TX") or use "US".`,
    searchNoSection: (keyword: string, location: string, page: number) =>
        `No directory section for ${keyword} in ${location} (page ${page}).`,
    searchRateLimited: 'Part of this task could not be completed — the data source is rate-limiting it.',
    searchNoResults: (keyword: string, location: string) => `No businesses found for ${keyword} in ${location}.`,

    scrapeSkipNoUrls: 'No URLs provided.',
    scrapeSkipNotProfile: 'Skipping a URL that is not a supported Hotfrog profile link.',
    scrapeUnavailable: 'A profile page is unavailable right now.',
    scrapeNoName: 'Could not read a business name from one profile.',
    scrapeFailed: 'A profile could not be read right now.',
} as const;
