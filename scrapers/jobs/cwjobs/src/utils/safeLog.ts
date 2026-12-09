/**
 * Single choke point for user-facing failure messages.
 *
 * Fixed, user-facing sentences only — never collection internals, URLs,
 * hostnames, parameters, or raw library error text.
 */

import { CwjobsClientError } from './cwjobsClient.js';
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
    if (error instanceof UserFacingError) return error.message;

    if (error instanceof SpendingLimitReachedError) return FailureMessages.spendingLimit;

    if (error instanceof CwjobsClientError) {
        if (error.statusCode === 404) return FailureMessages.notFound;
        if (error.statusCode === 429) return FailureMessages.rateLimited;
        if (typeof error.statusCode === 'number' && error.statusCode >= 500) return FailureMessages.upstream;
        return FailureMessages.failed;
    }

    if (error instanceof Error) {
        const msg: string = error.message;
        if (/timed?[ -]?out|deadline/i.test(msg)) return FailureMessages.timeout;
        if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|EPIPE|getaddrinfo|network|socket|dns/i.test(msg)) {
            return FailureMessages.network;
        }
        if (/certificate|ssl|tls/i.test(msg)) return FailureMessages.tls;
        return FailureMessages.somethingWrong;
    }
    return FailureMessages.somethingWrong;
}

/** Alias used at log call sites for readability. */
export function toUserMessage(error: unknown): string {
    return safeErrorMessage(error);
}
