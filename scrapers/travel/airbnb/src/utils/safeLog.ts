/**
 * Log + error safety helpers.
 *
 * Single choke point for anything the user can see. Failures become fixed,
 * human sentences; any accidental URL / host / parameter text is scrubbed
 * before it reaches a log line, the run output, or a webhook payload.
 */

import { CollectionError } from '../client.js';

/** Convert any thrown value into a fixed, user-safe sentence. */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof CollectionError) {
        switch (error.reason) {
            case 'not_found':
                return 'The requested item could not be found.';
            case 'rate_limited':
                return 'Temporarily rate limited. Retrying shortly…';
            case 'challenge':
                return 'This item could not be collected. A proxy is recommended for reliable runs.';
            case 'invalid_input':
                return 'The market name or listing link could not be processed.';
            default:
                return 'The item could not be collected. Try again or use a proxy.';
        }
    }
    return 'Something went wrong while processing this item.';
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'`)\]>,]+/gi;
const PROXY_CREDENTIAL_PATTERN = /[a-z0-9._%-]+:[a-z0-9._%-]+@[a-z0-9.-]+:\d+/gi;
const HOST_PORT_PATTERN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)+:\d{2,5}\b/gi;

/**
 * Strip anything that could leak how a value was obtained. Applied to every
 * user-visible string as a belt-and-braces guard.
 */
export function scrub(text: string): string {
    return text
        .replace(URL_PATTERN, '[link hidden]')
        .replace(PROXY_CREDENTIAL_PATTERN, '[connection hidden]')
        .replace(HOST_PORT_PATTERN, '[connection hidden]')
        .trim();
}

/** Fixed user-facing strings — never built from raw provider output. */
export const LogMessages = {
    requestRetry: 'Busy — retrying shortly…',
    marketStart: (market: string) => `Collecting market "${market}"…`,
    marketComplete: (market: string, found: number) => `Market "${market}": ${found} listing(s)`,
    marketEmpty: (market: string) =>
        `Market "${market}" returned no listings. Check the market name, dates, or connection settings.`,
    listingFailed: (listingId: string) => `Could not collect listing ${listingId}.`,
    listingNotFound: (listingId: string) => `Listing ${listingId} is not available or does not exist.`,
    hostEnrich: (count: number) => `Attaching host details for ${count} listing(s) — adds a little extra time per listing.`,
    hostEnrichFailed: (listingId: string) => `Host details unavailable for listing ${listingId}.`,
    upgradeNudge:
        'Upgrade to a paid Apify plan to unlock full, unlimited results for this Actor.',
} as const;
