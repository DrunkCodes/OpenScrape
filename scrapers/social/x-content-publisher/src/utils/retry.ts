/**
 * Reactive retry for write actions.
 *
 * Two safety rules distinguish this from a read client:
 *  - Idempotent ops (like, follow, delete, list membership) retry on
 *    429 / 5xx / transport.
 *  - Content-creating ops (post, reply, quote, community post) are
 *    RETRY-NEVER once the request has been dispatched: a timeout after send is
 *    ambiguous (the post may already be live), so we never resend and risk a
 *    duplicate. Only a pre-flight transport failure is safe to retry.
 */

import type { RetryOptions } from '../types.js';

export type ApiErrorCode =
    | 'auth' // owner key rejected
    | 'auth_expired' // user session rejected (401/403)
    | 'proxy' // 407
    | 'not_found' // 404
    | 'invalid' // other 4xx (bad request)
    | 'rate_limited' // 429
    | 'ambiguous'; // timed out after dispatch (write may have landed)

export class ApiClientError extends Error {
    retryAfterMs?: number;

    constructor(
        message: string,
        public readonly status?: number,
        public readonly code?: ApiErrorCode,
    ) {
        super(message);
        this.name = 'ApiClientError';
    }
}

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function computeBackoffMs(attempt: number, options: RetryOptions): number {
    const exponential = options.baseDelayMs * 2 ** attempt;
    const capped = Math.min(exponential, options.maxDelayMs);
    const jitter = Math.floor(Math.random() * 250);
    return capped + jitter;
}

export function parseRetryAfterHeader(value: string | undefined): number | null {
    if (!value) return null;
    const asSeconds = Number(value);
    if (!Number.isNaN(asSeconds) && asSeconds >= 0) {
        return asSeconds * 1000;
    }
    const asDate = Date.parse(value);
    if (!Number.isNaN(asDate)) {
        const delta = asDate - Date.now();
        return delta > 0 ? delta : 0;
    }
    return null;
}

/** Default retryability: 429 and 5xx / transport (unknown status). */
export function isRetryableStatus(status: number | undefined): boolean {
    if (status === undefined) return true;
    return status === 429 || status >= 500;
}

export async function withRetry<T>(
    fn: () => Promise<T>,
    options: RetryOptions,
    isRetryable: (error: unknown) => boolean = (err) =>
        err instanceof ApiClientError ? isRetryableStatus(err.status) : true,
): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
        try {
            return await fn();
        } catch (error) {
            lastError = error;
            if (attempt >= options.maxRetries || !isRetryable(error)) {
                throw error;
            }
            let delayMs = computeBackoffMs(attempt, options);
            if (error instanceof ApiClientError && error.status === 429 && error.retryAfterMs !== undefined) {
                delayMs = Math.max(delayMs, error.retryAfterMs);
            }
            await sleep(delayMs);
        }
    }
    throw lastError;
}
