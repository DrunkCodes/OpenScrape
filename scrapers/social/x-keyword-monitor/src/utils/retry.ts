/**
 * Reactive retry: wait and resend on 429 / 5xx / transport errors.
 * No proactive rate limiting — each run reacts to upstream status codes.
 */

import type { RetryOptions } from '../types.js';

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

export function isRetryableStatus(status: number | undefined): boolean {
    if (status === undefined) return true;
    return status === 429 || status >= 500;
}

export class ApiClientError extends Error {
    constructor(
        message: string,
        public readonly status?: number,
        public readonly code?:
            | 'auth'
            | 'auth_expired'
            | 'proxy'
            | 'not_found'
            | 'invalid'
            | 'private'
            | 'rate_limited',
    ) {
        super(message);
        this.name = 'ApiClientError';
    }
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
            if (error instanceof ApiClientError && error.status === 429) {
                const retryAfter = (error as ApiClientError & { retryAfterMs?: number }).retryAfterMs;
                if (retryAfter !== undefined) {
                    delayMs = Math.max(delayMs, retryAfter);
                }
            }
            await sleep(delayMs);
        }
    }
    throw lastError;
}
