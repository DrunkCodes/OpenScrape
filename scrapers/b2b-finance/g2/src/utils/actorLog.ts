/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (country: string) => `Region: ${country}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Catalog session ready',

    paying: 'Paying user — full output.',
    freeTierBlocked: 'This Actor requires a paid Apify plan. Upgrade your plan to access live G2 data.',
    freeTierLimited: (n: number) =>
        `Free tier active — results capped at ${n}. Upgrade to a paid Apify plan for unlimited G2 data exports.`,

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) => `Product Search: "${keyword}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} product(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Product Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Product Search is on but no keywords were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} search result(s) with full product details`,
    enrichFailed: (id: string) => `Temporary network issue while fetching full details for ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} product(s)`,

    categoryStart: (category: string, max: number) => `Category Browse: ${category} (max ${max})`,
    categorySkip: 'Category Browse is on but no categories were provided — skipped',
    categoryNotFound: (category: string) => `No products found for category: ${category}`,
    categoryDone: (n: number) => `Category Browse saved ${n} record(s)`,

    reviewsStart: (target: string, max: number) => `Reviews: ${target} (max ${max})`,
    reviewsSkip: 'Reviews is on but no products were provided — skipped',
    reviewsMissing: (target: string) => `No reviews found for: ${target}`,
    reviewsFailed: (target: string) => `Temporary network issue while fetching reviews for: ${target}`,
    reviewsDone: (n: number) => `Reviews saved ${n} record(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;

export interface ConsoleLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

/** Console logger for local runs — optional timestamp prefix, same message set. */
export function createConsoleLogger(stamp?: () => string): ConsoleLogger {
    const prefix = (): string => (stamp ? `${stamp()} ` : '');
    return {
        info: (message) => console.log(`${prefix()}[INFO] ${message}`),
        warning: (message) => console.warn(`${prefix()}[WARN] ${message}`),
        error: (message) => console.error(`${prefix()}[ERROR] ${message}`),
    };
}

