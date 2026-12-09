/**
 * Single choke point for user-facing failure messages.
 *
 * NEVER expose how data is collected: no URLs, hostnames, parameters, headers,
 * proxy hosts, or raw library error text (HTTP libraries embed the full URL in
 * their messages, and DNS errors name the proxy host). Every failure is rebuilt
 * into one of a small set of fixed, user-facing sentences. Never log an error
 * object itself — not even at debug level (users can raise the log level).
 * Ported from the proven Zillow Real-Time Data actor.
 */

import { PhClientError } from './phClient.js';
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
    notFound: 'The item could not be found. It may be unavailable.',
    rateLimited: 'Temporarily rate limited. Retrying…',
    upstream: 'The data source is temporarily unavailable. Try again shortly.',
    timeout: 'The connection timed out. Try again or use a proxy.',
    network: 'A network problem occurred. Try again or use a proxy.',
    tls: 'A secure connection problem occurred. Try again.',
    failed: 'The collection attempt could not be completed. Try again or use a proxy.',
    spendingLimit: 'Spending limit for this run reached — export finished gracefully.',
    somethingWrong: 'Something went wrong while collecting this item. Try again.',
} as const;

/** Convert any thrown value into a safe, fixed user-facing sentence. */
export function safeErrorMessage(error: unknown): string {
    // Curated messages (input validation, policy notices) are safe verbatim.
    if (error instanceof UserFacingError) return error.message;

    // Graceful stop requested by the spending-limit guard.
    if (error instanceof SpendingLimitReachedError) return FailureMessages.spendingLimit;

    // Structured collection errors: map status to a fixed sentence.
    if (error instanceof PhClientError) {
        if (error.statusCode === 404) return FailureMessages.notFound;
        if (error.statusCode === 429) return FailureMessages.rateLimited;
        if (typeof error.statusCode === 'number' && error.statusCode >= 500) return FailureMessages.upstream;
        return FailureMessages.failed;
    }

    // Anything else may be a library error whose text embeds a URL or host —
    // never forward it; classify by shape only.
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
