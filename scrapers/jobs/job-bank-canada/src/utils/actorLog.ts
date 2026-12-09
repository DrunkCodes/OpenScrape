/**
 * Fixed log copy for the run lifecycle. Keeps logs outcome-focused —
 * no collection internals ever reach the user.
 */

export const LogMessages = {
    streamingOutput: 'Streaming records to the dataset as they are finalized.',
    webhookEnabled: 'Webhook enabled — every row is saved to the dataset and also delivered to your URL.',
    runStart: (queries: number, location: string) =>
        `Starting job collection: ${queries} search(es)${location ? ` in ${location}` : ''}.`,
    jobRunComplete: (total: number) => `Run complete — ${total} record(s).`,
    noJobs: 'No jobs were collected this time. This is usually temporary — retrying later or with a proxy helps.',
    captchaRetry: 'Temporary issue — retrying…',
    requestRetry: 'Temporarily busy — retrying…',
    detailsProgress: (done: number, total: number) => `Full details: ${done}/${total} enriched…`,
};

export function formatEnabledFeatures(features: string[]): string {
    return features.join(', ');
}
