/**
 * Structured, secrecy-safe log messages for the whole run.
 * Every string here is fixed — no links, hosts, parameters, or internals.
 */
export const LogMessages = {
    requestRetry: 'Source is busy — retrying shortly…',
    sourceUnreachable: 'The source could not be reached — try again shortly, or check the run proxy settings.',
    companySiteFailed: 'That company website did not respond — moving on',
    searchBatch: (label: string, page: number, found: number) =>
        `Directory "${label}": page ${page} (${found} companies)`,
    searchComplete: (label: string, found: number, target: number) =>
        `Directory "${label}": ${found}/${target} rows`,
    marketUnsupported: (service: string, market: string) =>
        `No directory page found for "${service}"${market ? ` in "${market}"` : ''} — check the service and market fields`,
    detailsFailed: (name: string) => `Full details unavailable for ${name} — keeping the company row`,
    reviewsFailed: (name: string) => `Client reviews unavailable for ${name} — keeping the company row`,
    leadDetailsFailed: (name: string) => `Lead details unavailable for ${name}`,
    urlFailed: () => 'Could not load this company link.',
    pageFailed: () => 'Could not load part of the directory — moving on',
} as const;
