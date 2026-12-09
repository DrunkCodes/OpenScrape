/**
 * Authenticated write client for MANAGE operations. Every write is a POST whose
 * body always carries the user's `authToken` and sticky `proxy` (plus `ct0` if
 * supplied). Reads used only for @username -> id resolution go over the owner
 * key with no session.
 *
 * Safety model:
 *  - Idempotent ops (add / remove member) retry on 429 / 5xx / transport.
 *  - State-changing ops (create / update / delete) are RETRY-NEVER once
 *    dispatched: a post-send timeout is surfaced as `ambiguous` and never
 *    resent (avoids duplicate lists / double deletes). Only a pre-flight
 *    transport failure is safe to retry.
 *  - A 2xx create response without a new list id is treated as a failure — we
 *    refuse to claim success we cannot prove.
 */

import axios, { type AxiosError } from 'axios';
import {
    getApiBaseUrl,
    getApiKey,
    HTTP_TIMEOUT_MS,
    isStubMode,
    redactUpstream,
} from '../config/constants.js';
import type { RetryOptions } from '../types.js';
import { ApiClientError, parseRetryAfterHeader, withRetry } from '../utils/retry.js';
import type { RequestBudget } from '../utils/budget.js';
import { stubReadResponse, stubWriteResponse } from './stubData.js';

export interface WriteClientOptions {
    authToken: string;
    ct0: string;
    userProxy: string;
    retry: RetryOptions;
    /** Optional shared run-wide upstream request ceiling. */
    budget?: RequestBudget;
}

const RETRYABLE = (err: unknown): boolean => {
    if (!(err instanceof ApiClientError)) return true;
    if (err.code === 'ambiguous' || err.code === 'auth_expired' || err.code === 'proxy') return false;
    if (err.code === 'not_found' || err.code === 'invalid' || err.code === 'private') return false;
    if (err.status === 429) return true;
    if (err.status === undefined) return true; // transport (pre-dispatch)
    return err.status >= 500;
};

export class WriteClient {
    private readonly baseUrl: string;
    private readonly apiKey: string;
    private readonly authToken: string;
    private readonly ct0: string;
    private readonly userProxy: string;
    private readonly retry: RetryOptions;
    private readonly budget?: RequestBudget;
    private requestCount = 0;

    constructor(options: WriteClientOptions) {
        this.baseUrl = getApiBaseUrl();
        this.apiKey = getApiKey();
        this.authToken = options.authToken;
        this.ct0 = options.ct0;
        this.userProxy = options.userProxy;
        this.retry = options.retry;
        this.budget = options.budget;
    }

    get upstreamRequestCount(): number {
        return this.requestCount;
    }

    /** Owner-key read used only to resolve @usernames to numeric ids. */
    async get<T = unknown>(path: string, params: Record<string, string>): Promise<T> {
        this.budget?.spend();
        if (isStubMode()) {
            this.requestCount++;
            return stubReadResponse(path, params) as T;
        }
        return withRetry(
            async () => {
                this.requestCount++;
                try {
                    const response = await axios.request<T>({
                        method: 'GET',
                        url: `${this.baseUrl}${path}`,
                        params,
                        headers: { 'X-API-Key': this.apiKey, Accept: 'application/json' },
                        timeout: HTTP_TIMEOUT_MS.write,
                    });
                    return response.data;
                } catch (error) {
                    throw this.mapAxiosError(error, false);
                }
            },
            this.retry,
            RETRYABLE,
        );
    }

    /** Idempotent write (add / remove member). Retries on 429 / 5xx / transport. */
    async post<T = unknown>(
        path: string,
        body: Record<string, unknown>,
        timeoutMs: number = HTTP_TIMEOUT_MS.write,
    ): Promise<T> {
        return this.request<T>(path, body, timeoutMs, false);
    }

    /**
     * State-changing write (create / update / delete). Retry-never once
     * dispatched: a post-send timeout is surfaced as `ambiguous`.
     */
    async postOnce<T = unknown>(
        path: string,
        body: Record<string, unknown>,
        timeoutMs: number = HTTP_TIMEOUT_MS.mutate,
    ): Promise<T> {
        return this.request<T>(path, body, timeoutMs, true);
    }

    private buildBody(body: Record<string, unknown>): Record<string, unknown> {
        const full: Record<string, unknown> = {
            authToken: this.authToken,
            proxy: this.userProxy,
            ...body,
        };
        if (this.ct0) full.ct0 = this.ct0;
        return full;
    }

    private async request<T>(
        path: string,
        body: Record<string, unknown>,
        timeoutMs: number,
        isMutation: boolean,
    ): Promise<T> {
        // Reserve a budget slot before dispatch. For state-changing writes this
        // throws *before* anything is sent, so a budget stop is safe (never
        // ambiguous) and the action is recorded as skipped, not attempted.
        this.budget?.spend();

        if (isStubMode()) {
            this.requestCount++;
            return stubWriteResponse(path, body) as T;
        }

        const fullBody = this.buildBody(body);

        return withRetry(
            async () => {
                this.requestCount++;
                try {
                    const response = await axios.request<T>({
                        method: 'POST',
                        url: `${this.baseUrl}${path}`,
                        data: fullBody,
                        headers: {
                            'X-API-Key': this.apiKey,
                            Accept: 'application/json',
                            'Content-Type': 'application/json',
                        },
                        timeout: timeoutMs,
                    });
                    return response.data;
                } catch (error) {
                    throw this.mapAxiosError(error, isMutation);
                }
            },
            this.retry,
            RETRYABLE,
        );
    }

    private mapAxiosError(error: unknown, isMutation: boolean): ApiClientError {
        if (!axios.isAxiosError(error)) {
            return new ApiClientError('Could not reach the data source.');
        }
        const ax = error as AxiosError<{ error?: { message?: string }; message?: string }>;
        const status = ax.response?.status;

        // No HTTP response: timeout vs transport.
        if (!ax.response) {
            const isTimeout = ax.code === 'ECONNABORTED' || ax.code === 'ETIMEDOUT';
            if (isMutation && isTimeout) {
                // Ambiguous: the write may already have landed. Never retry.
                return new ApiClientError(
                    'Sent but confirmation timed out; not retried to avoid duplicates.',
                    undefined,
                    'ambiguous',
                );
            }
            // Pre-dispatch transport error (or idempotent timeout): safe to retry.
            return new ApiClientError('Could not reach the data source.');
        }

        const bodyMsg = redactUpstream(
            ax.response?.data?.error?.message ?? ax.response?.data?.message ?? ax.message,
        );

        if (status === 429) {
            const retryAfterMs =
                parseRetryAfterHeader(ax.response?.headers?.['retry-after'] as string | undefined) ??
                parseRetryAfterHeader(ax.response?.headers?.['x-ratelimit-reset'] as string | undefined);
            const err = new ApiClientError('Rate limited; backed off and retried.', 429, 'rate_limited');
            err.retryAfterMs = retryAfterMs ?? undefined;
            return err;
        }

        if (status === 401 || status === 403) {
            return new ApiClientError('Your X session/token is invalid or expired.', status, 'auth_expired');
        }

        if (status === 407) {
            return new ApiClientError('Your proxy was rejected; check credentials.', status, 'proxy');
        }

        if (status === 404) {
            return new ApiClientError(bodyMsg || 'Target not found.', 404, 'not_found');
        }

        if (status && status >= 400 && status < 500) {
            return new ApiClientError(bodyMsg || `Request rejected (${status}).`, status, 'invalid');
        }

        if (status && status >= 500) {
            return new ApiClientError(bodyMsg || `Temporary upstream error (${status}).`, status);
        }

        return new ApiClientError('Could not reach the data source.');
    }
}

/**
 * Extract the flat result fields from any list write envelope.
 *
 * Upstream shapes vary by action family:
 *  - list create → `data.id` is the new list id (may also carry `data.action`).
 *  - add/remove member → `data.action` + `data.success`; ids echoed in
 *    `data.metadata` (`list_id`, `user_id`); `data.id` is a receipt id.
 *  - update/delete → `data.id` echoes the affected list id.
 */
export function extractResult(payload: unknown): {
    resultId: string | null;
    apiAction: string | null;
    success: boolean | null;
} {
    if (!payload || typeof payload !== 'object') {
        return { resultId: null, apiAction: null, success: null };
    }
    const root = payload as Record<string, unknown>;
    const data = (root.data && typeof root.data === 'object' ? root.data : {}) as Record<string, unknown>;
    const meta = (data.metadata && typeof data.metadata === 'object' ? data.metadata : {}) as Record<string, unknown>;

    const numeric = (v: unknown): string | null =>
        (typeof v === 'string' || typeof v === 'number') && /^\d+$/.test(String(v)) ? String(v) : null;

    const apiAction = typeof data.action === 'string' ? data.action : null;
    const success = typeof data.success === 'boolean' ? data.success : null;
    const resultId =
        numeric(data.id) ?? numeric(meta.list_id) ?? numeric(meta.user_id) ?? numeric(root.id);

    return { resultId, apiAction, success };
}

/** The new list id from a create response, or null if none was returned. */
export function extractNewListId(payload: unknown): string | null {
    if (!payload || typeof payload !== 'object') return null;
    const root = payload as Record<string, unknown>;
    const data = (root.data && typeof root.data === 'object' ? root.data : {}) as Record<string, unknown>;
    const meta = (data.metadata && typeof data.metadata === 'object' ? data.metadata : {}) as Record<string, unknown>;
    const numeric = (v: unknown): string | null =>
        (typeof v === 'string' || typeof v === 'number') && /^\d+$/.test(String(v)) ? String(v) : null;
    return numeric(data.id) ?? numeric(meta.list_id) ?? numeric(root.id);
}

export function createWriteClient(options: WriteClientOptions): WriteClient {
    return new WriteClient(options);
}
