export const LogMessages = {
    paying: 'Paying user — full output.',
    blocked: 'This Actor requires a paid Apify plan. Upgrade your plan to access live Etsy data.',
    limited: (n: number) => `Free trial — up to ${n} results. Upgrade your Apify plan for full Etsy exports.`,
    complete: (n: number) => `Run complete — ${n} record(s) saved.`,
    spendingLimitReached: 'Run stopped — your spending limit for this run was reached.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    webhookFailed: 'Webhook delivery failed for one record; the dataset write succeeded.',
    detailsUnavailable: 'Full details unavailable; the partial listing was saved.',
} as const;
