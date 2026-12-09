/**
 * Structured, secrecy-safe log messages for the whole run.
 * Every string here is fixed — no URLs, hosts, parameters, or internals.
 */
export const LogMessages = {
    requestRetry: 'Source is busy — retrying shortly…',
    searchBatch: (label: string, depth: number, found: number) =>
        `Search "${label}": batch ${depth} (${found} businesses)`,
    searchComplete: (label: string, found: number, target: number) =>
        `Search "${label}": ${found}/${target} results`,
    urlLoaded: (label: string) => `Listing saved: ${label}`,
    urlFailed: () => 'Could not load this listing.',
    leadDetailsFailed: (name: string) => `Lead details unavailable for ${name}`,
    detailsFailed: (name: string) => `Full details unavailable for ${name} — keeping the listing row`,
    pageFailed: () => 'Could not load part of the directory — moving on',
    cityUnsupported: (city: string) =>
        `Could not use "${city}" as a city — check the spelling, or leave the city empty for a nationwide search`,
} as const;

/**
 * Rebuild any thrown error into a fixed, user-safe sentence.
 * Single choke point: raw error objects are never logged (they can embed
 * URLs, hosts, parameters, and proxy details).
 */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof Error && error.name === 'GelbeSeitenClientError') {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404) return 'The requested item could not be found.';
        if (status === 429) return 'Temporarily rate limited. Retrying…';
        if (typeof status === 'number' && status >= 400) {
            return 'The source refused the request — try again, or check the run proxy settings.';
        }
        return 'A network problem interrupted the request. Try again.';
    }
    return 'Something went wrong while processing this item. Try again.';
}
