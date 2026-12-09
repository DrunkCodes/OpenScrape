/**
 * Structured, secrecy-safe log messages for the whole run.
 * Every string here is fixed — no URLs, hosts, parameters, or internals.
 */
export const LogMessages = {
    requestRetry: 'Source is busy — retrying shortly…',
    sourceUnreachable:
        'The source could not be reached — try again shortly, or check the run proxy settings.',
    searchBatch: (label: string, batch: number, found: number) =>
        `Search "${label}": batch ${batch} (${found} businesses)`,
    searchComplete: (label: string, found: number, target: number) =>
        `Search "${label}": ${found}/${target} results`,
    urlLoaded: (label: string) => `Business saved: ${label}`,
    urlFailed: () => 'Could not load this business.',
    leadDetailsFailed: (name: string) => `Lead details unavailable for ${name}`,
    detailsFailed: (name: string) => `Full details unavailable for ${name} — keeping the business row`,
    pageFailed: () => 'Could not load part of the directory — moving on',
    locationUnsupported: (location: string) =>
        `Could not resolve "${location}" — use the "City, ST" format (e.g. "New York, NY")`,
} as const;

/**
 * Canonical sanitizer lives in `./safeLog.js` — re-exported here so existing
 * call sites keep working against a single choke point.
 */
export { safeErrorMessage } from './safeLog.js';
