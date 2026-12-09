/** User-facing log strings — no collection details, no raw errors. */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled features: ${features.join(', ')}`,
    runBudget: (max: number, jobs: string, companies: string) =>
        `Run budget: ${max} (jobs: ${jobs}, companies: ${companies})`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — every row is saved to the dataset and also delivered to your URL.`,
    gateSkipped: 'Free-tier gate: not applicable — running without gating.',

    spendingLimitReached: 'Spending limit for this run reached — finishing gracefully.',
    spendingLimitWrite: 'Spending limit for this run reached — export finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s).`,

    boardStart: (n: number) => `Collecting ${n} board view(s)…`,
    boardSkip: 'Board view skipped — continuing with the views that succeeded.',
    remoteFilter: (n: number) => `Remote filter kept ${n} listing(s).`,
    boardFound: (n: number) => `Board discovery found ${n} listing(s).`,
    jobEnrichFailed: 'Full posting unavailable for one job — keeping fast card.',
    companiesStart: (n: number) => `Collecting ${n} compan${n === 1 ? 'y' : 'ies'}…`,
    companySkipped: 'One company profile unavailable — continuing.',

    scrapeStart: (jobs: number, companies: number) =>
        `Collecting ${jobs} job URL(s) and ${companies} company URL(s)…`,
    jobUrlSkipped: 'One job URL unavailable — continuing.',
    companyUrlSkipped: 'One company URL unavailable — continuing.',

    webhookFailed: 'Webhook delivery failed',
} as const;
