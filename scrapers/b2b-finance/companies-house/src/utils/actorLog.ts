/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    requestRetry: 'Busy — retrying shortly…',
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: 'Region: United Kingdom',
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Registry session ready',

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (keyword: string, target: number) => `Company Search: "${keyword}" — up to ${target} company row(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} company row(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Company Search saved ${count} record(s)`,
    searchSkipNoKeywords: 'Company Search is on but no names or numbers were provided — skipped',
    briefRead: 'Your one-sentence brief was read as:',
    briefUnclear:
        'Could not read anything useful from the brief — nothing was changed. Try e.g. "active plumbers in Leeds with websites".',
    searchPlanCount: (n: number) => `Company Search: ${n} search(es) queued`,
    industryResolved: (source: string, resolved: string) => `Industry "${source}" → ${resolved}`,
    industryUnresolved: (keyword: string) =>
        `No industry matched "${keyword}" — skipped. Try a plainer term such as "plumbing", "software", or "restaurant".`,
    enrichStart: (n: number) => `Adding full company details to ${n} search result(s)`,
    enrichFailed: (target: string) =>
        `Temporary network issue while fetching details for ${target} — the search card was still saved`,
    enrichDone: (n: number) => `Full company details merged into ${n} company row(s)`,

    detailsStart: (n: number) => `Company Details: ${n} company row(s)`,
    detailsSkip: 'Company Details is on but no companies were provided — skipped',
    detailsMissing: (target: string) => `No company found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching company: ${target}`,
    detailsDone: (n: number) => `Company Details saved ${n} record(s)`,

    officersStart: (company: string, max: number) => `Officers: ${company} (max ${max})`,
    officersSkip: 'Officers is on but no companies were provided — skipped',
    officersNotFound: (company: string) => `No officers found for: ${company}`,
    officersPage: (company: string, page: number, n: number) => `${company} page ${page}: ${n} officer(s)`,
    officersCompanyDone: (company: string, n: number) => `${company}: saved ${n} officer(s)`,
    officersDone: (n: number) => `Officers saved ${n} total`,

    filingsStart: (company: string, max: number) => `Filing History: ${company} (max ${max})`,
    filingsSkip: 'Filing History is on but no companies were provided — skipped',
    filingsNotFound: (company: string) => `No filings found for: ${company}`,
    filingsPage: (company: string, page: number, n: number) => `${company} page ${page}: ${n} filing(s)`,
    filingsCompanyDone: (company: string, n: number) => `${company}: saved ${n} filing(s)`,
    filingsDone: (n: number) => `Filing History saved ${n} total`,

    chargesStart: (company: string, max: number) => `Charges & Insolvency: ${company} (max ${max})`,
    chargesSkip: 'Charges & Insolvency is on but no companies were provided — skipped',
    chargesNotFound: (company: string) => `No charges or insolvency records for: ${company}`,
    chargesCompanyDone: (company: string, charges: number, cases: number) =>
        `${company}: saved ${charges} charge(s) and ${cases} insolvency case(s)`,
    chargesDone: (n: number) => `Charges & Insolvency saved ${n} total`,

    ownershipStart: (company: string, max: number) => `Ownership: ${company} (max ${max})`,
    ownershipSkip: 'Ownership is on but no companies were provided — skipped',
    ownershipNotFound: (company: string) => `No owners on file for: ${company}`,
    ownershipCompanyDone: (company: string, n: number) => `${company}: saved ${n} owner row(s)`,
    ownershipDone: (n: number) => `Ownership saved ${n} total`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} company link(s)`,
    scrapeSkip: 'Scrape By URL is on but no links were provided — skipped',
    scrapeMissing: (url: string) => `No company found for link: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing link: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    leadDetailsStart: (n: number) => `Looking up public contact details for ${n} company row(s)…`,
    leadDetailsDone: (n: number) => `Contact details added where available (${n} row(s) checked)`,
    leadDetailsFailed: 'Contact lookup could not run this time — every company row was still saved.',

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
