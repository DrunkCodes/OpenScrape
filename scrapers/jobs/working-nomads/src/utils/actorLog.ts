/** User-facing log strings — no collection details, no hosts, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled features: ${features.join(', ')}`,
    runBudget: (max: number, jobsCap: string) => `Run budget: ${max} (jobs: ${jobsCap})`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — every row is saved to the dataset and also delivered to your URL.`,

    spendingLimitReached: 'Spending limit for this run reached — finishing gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s).`,

    searchStart: 'Collecting live remote jobs…',
    searchMatched: (live: number, matched: number) => `Live feed: ${live} job(s), ${matched} matched.`,
    searchNoMatch:
        'No jobs matched this time. This is usually temporary — try broader keywords or retry later.',

    enrichStart: (n: number) => `Adding apply links to ${n} job(s) when available…`,
    enrichUnavailable: (title: string, reason: string) =>
        `Apply link unavailable for ${title}: ${reason}`,

    urlsStart: (n: number) => `Collecting ${n} pasted job link(s)…`,
    urlsSkip: 'Skipping a link that is not a Working Nomads job page.',

    sessionReady: 'Session ready',
    sessionWarm: 'Warming connection…',
    busyRetry: (status: number, attempt: number, max: number) =>
        `Temporarily busy (status ${status}) — retrying (${attempt}/${max})`,
    connectionRetry: (attempt: number, max: number) => `Connection failed — retrying (${attempt}/${max})`,
} as const;
