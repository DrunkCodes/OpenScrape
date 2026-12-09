/**
 * Every log line the Actor prints. Kept in one place so wording stays
 * outcome-focused and never describes how the data is collected.
 */
export const LogMessages = {
    metroStart: (label: string) => `Collecting listings for ${label}…`,
    metroEmpty: (label: string) => `No listings matched your filters in ${label}.`,
    metroDone: (label: string, found: number) => `${label}: ${found} listing(s) exported.`,
    leadFound: (address: string, agent: string) => `Lead details added for ${address} (${agent}).`,
    leadMissing: (address: string) => `No lead details found for ${address} — listing still exported.`,
    busy: 'Busy — retrying shortly…',
    routeChange: 'Adjusting connection route…',
    webhookFailed: 'Webhook delivery failed for this row — it is still saved to the dataset.',
    dataSourceUnavailable: 'The data source is temporarily unavailable. Try again shortly.',
    finish: (exported: number, leads: number) =>
        `Done. Exported ${exported} listing(s); lead details on ${leads}.`,
} as const;
