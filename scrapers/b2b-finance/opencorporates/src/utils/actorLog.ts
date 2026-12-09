/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    requestRetry: 'Busy — retrying shortly…',
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: 'Coverage: global company registry data (140+ jurisdictions)',
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Data session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) => `Company Search: "${keyword}" — up to ${target} company row(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} company row(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Company Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Company Search is on but no search terms were provided — skipped',
    searchTotalReported: (n: number) => `Matching companies reported by the source: ${n}`,
    enrichStart: (n: number) => `Adding full company details to ${n} search result(s)`,
    enrichFailed: (target: string) =>
        `Temporary network issue while fetching details for ${target} — the search card was still saved`,
    enrichDone: (n: number) => `Full company details merged into ${n} company row(s)`,

    officersStart: (keyword: string, target: number) => `People & Officers: "${keyword}" — up to ${target} row(s)`,
    officersSkip: 'People & Officers is on but no names were provided — skipped',
    officersPage: (page: number, found: number) => `Officers page ${page}: ${found} row(s)`,
    officersNoMore: (page: number) => `Officers page ${page}: no more results`,
    officersDone: (n: number) => `People & Officers saved ${n} record(s)`,

    detailsStart: (n: number) => `Company Details: ${n} company row(s)`,
    detailsSkip: 'Company Details is on but no companies were provided — skipped',
    detailsMissing: (target: string) => `No company found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching company: ${target}`,
    detailsDone: (n: number) => `Company Details saved ${n} record(s)`,

    filingsStart: (company: string, max: number) => `Filings: ${company} (max ${max})`,
    filingsSkip: 'Filings is on but no companies were provided — skipped',
    filingsNotFound: (company: string) => `No filings on file for: ${company}`,
    filingsPage: (company: string, page: number, n: number) => `${company} page ${page}: ${n} filing(s)`,
    filingsCompanyDone: (company: string, n: number) => `${company}: saved ${n} filing(s)`,
    filingsDone: (n: number) => `Filings saved ${n} total`,

    ownershipStart: (company: string, max: number) => `Ownership & Control: ${company} (max ${max})`,
    ownershipSkip: 'Ownership & Control is on but no companies were provided — skipped',
    ownershipNotFound: (company: string) => `No control records on file for: ${company}`,
    ownershipCompanyDone: (company: string, n: number) => `${company}: saved ${n} control row(s)`,
    ownershipDone: (n: number) => `Ownership & Control saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} link(s)`,
    scrapeSkip: 'Scrape By URL is on but no links were provided — skipped',
    scrapeMissing: (url: string) => `No company, officer, or control record found for link: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing link: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    leadDetailsStart: (n: number) => `Looking up public contact details for ${n} company row(s)…`,
    leadDetailsDone: (n: number) => `Contact details added where available (${n} row(s) checked)`,
    leadDetailsFailed: 'Contact lookup could not run this time — every company row was still saved.',

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
