/** User-facing log messages — no implementation details. */

export const LogMessages = {
    requestRetry: 'Temporary slowdown — retrying…',
    connectionRetry: 'Connection paused — retrying…',
    runStart: (queryCount: number, location: string) =>
        `Starting job search — ${queryCount} keyword(s), location: ${location}`,
    parallelSearchStart: (keywords: number, parallel: number) =>
        `Job search: ${keywords} keyword(s), up to ${parallel} at a time for faster results`,
    parallelCompanyStart: (companies: number, parallel: number) =>
        `Company jobs: ${companies} company(ies), up to ${parallel} at a time`,
    parallelUrlStart: (urls: number, parallel: number) =>
        `Job links: ${urls} link(s), up to ${parallel} at a time`,
    jobSearchStart: (query: string, location: string, target: number) =>
        `Searching "${query || 'all jobs'}" in ${location} (up to ${target} results)…`,
    jobSearchComplete: (query: string, found: number) =>
        `"${query || 'all jobs'}": ${found} job(s) collected`,
    jobSearchPage: (query: string, page: number, count: number) =>
        `"${query || 'all jobs'}" page ${page}: ${count} listing(s)`,
    streamingOutput: 'Results stream to your dataset as each job is collected.',
    webhookEnabled: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    jobRunComplete: (total: number) => `Run complete — ${total} job(s) in your dataset`,
    jobRunPartial: (total: number) => `Job search: ${total} job(s) collected`,
    jobSearchPaused: 'Search paused — could not load more results for this query',
    jobListingUnavailable: (title: string | null) =>
        `Listing unavailable${title ? ` (${title})` : ''} — skipping`,
    companySearchStart: (company: string, target: number) =>
        `Company jobs: "${company}" (up to ${target} results)…`,
    companySearchComplete: (company: string, found: number) =>
        `Company "${company}": ${found} job(s) collected`,
    companySearchPaused: (company: string) =>
        `Company jobs paused for "${company}" — could not load more results`,
    scrapeByUrlComplete: (count: number) => `Job links: ${count} job(s) collected`,
} as const;

const FEATURE_LABELS: Record<string, string> = {
    job_search: 'Job search',
    company_jobs: 'Company jobs',
    scrape_by_url: 'Job links',
};

export function formatEnabledFeatures(features: string[]): string {
    return features.map((f) => FEATURE_LABELS[f] ?? f).join(', ');
}