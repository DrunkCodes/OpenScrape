/** User-facing log messages — no implementation details. */

export const LogMessages = {
    requestRetry: 'Busy — retrying shortly…',
    runStart: (queryCount: number, tagCount: number) =>
        `Starting job search — ${queryCount} keyword(s), ${tagCount} tag(s)`,
    searchBatchStart: (tasks: number) => `Job search: ${tasks} task(s) queued`,
    urlBatchStart: (urls: number) => `Job links: processing ${urls} URL(s)`,
    jobSearchStart: (label: string, target: number) =>
        `Searching "${label}" (up to ${target} results)…`,
    jobSearchComplete: (label: string, found: number) =>
        `"${label}": ${found} job(s) saved`,
    streamingOutput: 'Results stream to your dataset as each job is collected.',
    webhookEnabled: 'Webhook enabled — each record is saved to the dataset and also sent to your URL.',
    jobRunComplete: (total: number) => `Run complete — ${total} job(s) in your dataset`,
    jobRunPartial: (total: number) => `Job search finished — ${total} job(s) saved so far`,
    jobSearchPaused: 'No more matching jobs for this search',
    jobListingUnavailable: (title: string | null) =>
        `Job unavailable${title ? `: ${title}` : ''}`,
    invalidJobUrl: 'Invalid job link — skipping',
    unsupportedJobUrl: 'Unsupported job link — skipping',
    jobLoadFailed: 'Could not load job — skipping',
    scrapeByUrlComplete: (count: number) => `Job links: ${count} job(s) saved`,
} as const;

const FEATURE_LABELS: Record<string, string> = {
    job_search: 'Job search',
    scrape_by_url: 'Job links',
};

export function formatEnabledFeatures(features: string[]): string {
    return features.map((f) => FEATURE_LABELS[f] ?? f).join(', ');
}