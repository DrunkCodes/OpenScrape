/** User-facing log strings — no internal collection details, no raw errors. */
import type { RunLogger } from '../types.js';

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Directory session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, location: string, target: number) =>
        `Business search: "${keyword}" in "${location}" — up to ${target} result(s)`,
    searchPage: (page: number, found: number) => `Result page ${page}: ${found} business(es)`,
    searchNoMore: (page: number) => `Result page ${page}: no more results`,
    searchDone: (count: number) => `Business search saved ${count} record(s)`,
    searchSkipNoTasks: 'Business search is on but no search tasks were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} business(es) with full profile details`,
    enrichDone: (n: number) => `Full details merged into ${n} business(es)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;

export function createActorLogger(impl?: Partial<RunLogger>): RunLogger {
    return {
        info: impl?.info ?? ((message: string) => console.log(message)),
        warning: impl?.warning ?? ((message: string) => console.warn(message)),
        error: impl?.error ?? ((message: string) => console.error(message)),
    };
}
