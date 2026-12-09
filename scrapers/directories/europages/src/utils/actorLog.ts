/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (market: string) => `Market: ${market}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    lanesWarming: (n: number) =>
        `Preparing ${n} parallel detail worker(s) in the background — the search starts right away`,
    lanesReady: (n: number) => `Detail workers ready: ${n} dedicated session(s)`,

    spendingLimitReached: 'Charge limit for this run reached — no further results can be delivered.',
    chargeLimitDetail: (maxUsd: number) =>
        `This run's maximum cost is $${maxUsd.toFixed(2)} — raise it for this run to collect more results.`,
    spendingLimitExit: 'Charge limit for this run reached — finished gracefully.',
    saveFailed: 'Results could not be saved — stopping the run before doing more work.',
    saveFailureDetail: (detail: string) => `Storage error: ${detail}`,
    saveFailedExit: (detail: string) =>
        `Results could not be saved (${detail}) — the run stopped rather than losing data. Retry the run.`,
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (term: string, market: string, target: number) =>
        market === 'all of Europe'
            ? `Search: "${term}" across all of Europe — up to ${target} supplier(s)`
            : `Search: "${term}" in ${market} — up to ${target} supplier(s)`,
    searchPage: (page: number, found: number, total: number | null) =>
        `Supplier page ${page}: ${found} company(ies)` + (total != null ? ` of ${total} available` : ''),
    searchNoMore: (page: number) => `Supplier page ${page}: no more results`,
    searchNoData: (term: string, market: string) => `Search: no suppliers found for "${term}" in ${market}`,
    searchMarketFallback: (market: string, term: string) =>
        `No suppliers found for "${term}" in ${market} — searching all of Europe instead.`,
    searchDone: (count: number) => `Search saved ${count} record(s)`,
    searchSkipped: (target: number) => `Search: skipped — this task's ${target} supplier(s) were already collected`,

    detailsStart: (n: number) => `Company profiles: ${n} company(ies)`,
    detailsMissing: (target: string) => `No company found for: ${target}`,
    detailsInvalid: (target: string) =>
        `Skipped (not a Europages company link or id): ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching details for: ${target}`,
    detailsDone: (n: number) => `Company profiles saved ${n} record(s)`,

    leadStart: (n: number) => `Enriching ${n} company(ies) with lead details`,
    leadFailed: (id: string) => `Temporary network issue while fetching details for ${id} — company card saved`,
    leadDone: (n: number) => `Lead details merged into ${n} company(ies)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeInvalid: (url: string) => `Skipped (not a Europages supplier or company link): ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
