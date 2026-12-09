/**
 * Sanitized logging for actor runs.
 * Strictly adheres to the rule: never leak URLs, credentials, proxy hosts, or internal collection details.
 */

export function toSafeErrorMessage(err: unknown): string {
    if (!err) return 'Unknown error occurred';
    const raw = err instanceof Error ? err.message : String(err);
    const lower = raw.toLowerCase();

    if (lower.includes('econnreset') || lower.includes('econnrefused') || lower.includes('etimedout') || lower.includes('timeout')) {
        return 'Temporary network timeout while connecting to service';
    }
    if (lower.includes('429') || lower.includes('rate limit')) {
        return 'Rate limit encountered, backing off';
    }
    if (lower.includes('403') || lower.includes('forbidden') || lower.includes('blocked')) {
        return 'Service temporarily unavailable';
    }
    if (lower.includes('spending limit') || lower.includes('budget')) {
        return 'Spending limit reached';
    }

    // Strip proxy/url info
    return 'Temporary issue while fetching place details';
}

export const LogMessages = {
    webhookFailed: 'Failed to deliver webhook notification.',
    spendingLimit: 'User spending limit reached for this run. Finishing cleanly.',
    urlsRejected: (count: number) => `Skipped ${count} invalid Apple Maps URL(s).`,
    urlResolveFailed: (url: string) => `Could not locate business for link: ${url}`,
    urlFailed: (msg: string) => `Failed to process URL: ${msg}`,
    taskStart: (label: string, index: number, total: number) => `[${index}/${total}] Starting task "${label}"…`,
    taskStartWithin: (label: string, index: number, total: number, radius: number) => `[${index}/${total}] Starting task "${label}" (within ${radius}m)…`,
    taskComplete: (label: string, found: number, target: number) => `Finished task "${label}": ${found}/${target} place(s) exported.`,
    taskCompleteWithin: (label: string, found: number, target: number, radius: number) => `Finished task "${label}": ${found}/${target} place(s) within ${radius}m exported.`,
    taskEmpty: (label: string) => `No places found for task "${label}".`,
    taskFailed: (label: string, msg: string) => `Task "${label}" encountered an issue: ${msg}`,
    filtered: (count: number) => `Filtered out ${count} place(s) not meeting lead/filter criteria.`,
    outsideRadius: (count: number) => `Filtered out ${count} place(s) outside specified radius.`,
    webhookSummary: (ok: number, failed: number) => `Webhook notifications: ${ok} delivered, ${failed} failed.`,
    noRecords: 'No matching place records were exported.',
};
