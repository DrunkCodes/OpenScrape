/** User-facing log strings — no internal collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    parallelMode: (n: number) => `Parallel workers: up to ${n} concurrent tasks`,
    sessionReady: 'Market session ready',
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,

    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    searchStart: (query: string, target: number) => `Market Search: "${query}" — up to ${target} market(s)`,
    searchPage: (page: number, found: number) => `Search page ${page}: ${found} market(s)`,
    searchNoMore: (page: number) => `Search page ${page}: no more results`,
    searchDone: (count: number) => `Market Search saved ${count} record(s)`,
    searchSkipNoQueries: 'Market Search is on but no queries were provided — skipped',
    enrichStart: (n: number) => `Enriching ${n} market(s) with full details`,
    enrichFailed: (id: string) => `Temporary network issue while enriching market ${id} — search card saved`,
    enrichDone: (n: number) => `Full details merged into ${n} market(s)`,

    detailsStart: (n: number) => `Market Details: ${n} target(s)`,
    detailsSkip: 'Market Details is on but no slugs, IDs, or URLs were provided — skipped',
    detailsMissing: (target: string) => `No data found for: ${target}`,
    detailsFailed: (target: string) => `Temporary network issue while fetching market: ${target}`,
    detailsDone: (n: number) => `Market Details saved ${n} record(s)`,

    tradesStart: (cid: string, max: number) => `Live Trades: ${cid.slice(0, 18)}… (max ${max})`,
    tradesSkip: 'Live Trades is on but no condition IDs were provided — skipped',
    tradesDone: (n: number) => `Live Trades saved ${n} total`,

    walletActivityStart: (wallet: string, max: number) => `Wallet Activity: ${wallet.slice(0, 12)}… (max ${max})`,
    walletActivitySkip: 'Wallet Activity is on but no wallet addresses were provided — skipped',
    walletActivityDone: (n: number) => `Wallet Activity saved ${n} total`,

    walletPositionsStart: (wallet: string) => `Open Positions: ${wallet.slice(0, 12)}…`,
    walletPositionsSkip: 'Open Positions is on but no wallet addresses were provided — skipped',
    walletPositionsDone: (n: number) => `Open Positions saved ${n} total`,

    walletProfileStart: (wallet: string) => `Trader Profile: ${wallet.slice(0, 12)}…`,
    walletProfileSkip: 'Trader Profile is on but no wallet addresses were provided — skipped',
    walletProfileFailed: (wallet: string) => `Could not load profile: ${wallet.slice(0, 12)}…`,
    walletProfileDone: (n: number) => `Trader Profile saved ${n} profile(s)`,

    scrapeStart: (n: number) => `Scrape By URL: ${n} URL(s)`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeMissing: (url: string) => `No data found for URL: ${url}`,
    scrapeFailed: (url: string) => `Temporary network issue while processing URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
