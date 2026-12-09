/**
 * User-facing log messages.
 *
 * Keep every message about *what* the Actor does for the user — never about how
 * it retrieves or parses data.
 */

/**
 * Describe a failed read of the data source in plain language.
 *
 * The raw network error is deliberately never reused. The HTTP layer formats its
 * failures as `Request failed with status code 403 (Forbidden): GET <full url>`
 * and DNS failures name the proxy host, so the user-facing sentence is rebuilt
 * here from the actionable parts only — the status, or the transport category.
 */
export function describeSourceFailure(error: unknown): string {
    const candidate = (error ?? {}) as {
        name?: string;
        code?: string;
        statusCode?: number;
        response?: { statusCode?: number };
    };

    const status = candidate.response?.statusCode ?? candidate.statusCode;
    if (typeof status === 'number' && status > 0) {
        return `the data source declined the request (status ${status})`;
    }
    if (candidate.name === 'TimeoutError' || candidate.code === 'ETIMEDOUT') {
        return 'the data source did not answer in time';
    }
    if (candidate.code === 'ENOTFOUND' || candidate.code === 'ECONNREFUSED' || candidate.code === 'ECONNRESET') {
        return 'the data source could not be reached (temporary network or proxy problem)';
    }
    return 'the data source could not be reached';
}

/**
 * Last-resort guard for error text that is about to reach a user-visible surface
 * (a log line, `summary.errors`, or a failed-run message).
 *
 * `describeSourceFailure` is the primary choke point, but any failure added
 * later elsewhere must not leak a URL either — this strips URL-shaped fragments
 * while leaving ordinary sentences and file names intact.
 */
export function toSafeErrorMessage(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error ?? '');
    const text = raw
        .replace(/:\s*(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+/gi, '')
        .replace(/https?:\/\/\S+/gi, 'the data source')
        .replace(/[?&][\w.%-]+=[^\s&]*/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();

    return text || 'the data source could not be reached';
}
/** Human-friendly radius label: metres up to 1 km, kilometres above. */
function formatRadius(radiusMeters: number): string {
    return radiusMeters < 1000 ? `${radiusMeters} m` : `${Number((radiusMeters / 1000).toFixed(1))} km`;
}

export const LogMessages = {
    taskStart: (label: string, index: number, total: number) => `Task ${index}/${total}: "${label}"`,
    taskStartWithin: (label: string, index: number, total: number, radiusMeters: number) =>
        `Task ${index}/${total}: "${label}" (within ${formatRadius(radiusMeters)})`,
    taskComplete: (label: string, found: number, target: number) =>
        `Task "${label}": ${found}/${target} business(es)`,
    taskCompleteWithin: (label: string, found: number, target: number, radiusMeters: number) =>
        `Task "${label}": ${found}/${target} business(es) within ${formatRadius(radiusMeters)}`,
    taskEmpty: (label: string) =>
        `No businesses found for "${label}" — try a broader keyword, another location, or relax the filters.`,
    filtered: (count: number) => `${count} business(es) skipped by your filters.`,
    outsideRadius: (count: number) =>
        `${count} business(es) were outside the requested radius (or had no coordinates) and were excluded.`,
    urlsRejected: (count: number) =>
        `${count} link(s) were skipped — only Bing Maps business links can be scraped by URL.`,
    urlResolveFailed: (url: string) => `Could not find a business for ${url} — check the link and try again.`,
    urlFailed: (reason: string) => `Link could not be scraped: ${reason}`,
    webhookSummary: (delivered: number, failed: number) =>
        failed === 0
            ? `Webhook: ${delivered} record(s) delivered in real time.`
            : `Webhook: ${delivered} delivered, ${failed} failed — every record is still saved in this run's dataset.`,
    noRecords:
        'No results were exported. Try broader keywords, a different location, or relax the filters, then run again.',
    spendingLimit:
        'User spending limit reached — stopping further collection so you are not charged for unfinished work.',
    taskFailed: (label: string, reason: string) => `Task "${label}" failed: ${reason}`,
} as const;
