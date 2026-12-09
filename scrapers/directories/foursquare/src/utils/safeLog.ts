/**
 * Single choke point for user-facing failure messages.
 *
 * NEVER expose how data is collected: no addresses, parameters, headers,
 * access keys, destinations, or raw library error text (network libraries embed
 * the full address in their messages, and DNS failures name the routing host).
 * Every failure is rebuilt into one of a small set of fixed, user-facing
 * sentences. Never log an error object itself — not even at debug level.
 */

import { FoursquareClientError } from './foursquareClient.js';
import { SpendingLimitReachedError } from './spendingLimit.js';

/** Errors whose message is curated by us and safe to show verbatim. */
export class UserFacingError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'UserFacingError';
    }
}

/** Fixed user-facing sentences — the only failure text this Actor ever shows. */
export const FailureMessages = {
    notFound: 'The place could not be found. It may have closed or been removed.',
    invalidLink: 'That link is not a usable Foursquare place link.',
    rateLimited: 'Temporarily rate limited. Retrying…',
    upstream: 'The data source is temporarily unavailable. Try again shortly.',
    timeout: 'The connection timed out. Try again or use a proxy.',
    network: 'A network problem occurred. Try again or use a proxy.',
    tls: 'A secure connection problem occurred. Try again.',
    accessKeyMissing:
        'No Foursquare developer access key is configured for this run. Paste your own key in the "Your own Foursquare developer access key" field, or ask the Actor owner to configure the shared key.',
    accessKeyRejected:
        'The Foursquare developer access key was rejected. Check that the key is active and has access to place data.',
    premiumFields:
        'Full business hours, ratings and reviews are part of Foursquare premium developer data — continuing with the profile fields available on this access level.',
    failed: 'The collection attempt could not be completed. Try again or use a proxy.',
    spendingLimit: 'Spending limit for this run reached — export finished gracefully.',
    somethingWrong: 'Something went wrong while collecting this record. Try again.',
    /** The one sanctioned sentence for a per-record detail failure. */
    temporaryNetworkIssue: 'Temporary network issue while fetching details',
} as const;

/** Convert any thrown value into a safe, fixed user-facing sentence. */
export function safeErrorMessage(error: unknown): string {
    // Curated messages (input validation, policy notices) are safe verbatim.
    if (error instanceof UserFacingError) return error.message;

    // Graceful stop requested by the spending-limit guard.
    if (error instanceof SpendingLimitReachedError) return FailureMessages.spendingLimit;

    // Structured collection errors: map status to a fixed sentence.
    if (error instanceof FoursquareClientError) {
        if (error.accessKeyMissing) return FailureMessages.accessKeyMissing;
        if (error.accessKeyRejected) return FailureMessages.accessKeyRejected;
        if (error.statusCode === 404) return FailureMessages.notFound;
        if (error.statusCode === 429) return FailureMessages.rateLimited;
        if (typeof error.statusCode === 'number' && error.statusCode >= 500) return FailureMessages.upstream;
        return FailureMessages.failed;
    }

    // Anything else may be a library error whose text embeds an address or
    // host — never forward it; classify by shape only.
    const msg = error instanceof Error ? error.message : '';
    if (/timed?[ -]?out|deadline/i.test(msg)) return FailureMessages.timeout;
    if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|EPIPE|getaddrinfo|network|socket|dns/i.test(msg)) {
        return FailureMessages.network;
    }
    if (/certificate|ssl|tls/i.test(msg)) return FailureMessages.tls;
    return FailureMessages.somethingWrong;
}

/** Alias used at log call sites for readability. */
export function toUserMessage(error: unknown): string {
    return safeErrorMessage(error);
}
