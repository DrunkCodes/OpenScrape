/**
 * Read-only upstream HTTP client for public list data (owner key only — no
 * user login needed). GET requests carry the owner's `X-API-Key`; responses
 * are cached within a run and retried reactively on 429 / 5xx / transport.
 */

import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import {
    getApiBaseUrl,
    getApiKey,
    HTTP_TIMEOUT_MS,
    isStubMode,
    redactUpstream,
} from '../config/constants.js';
import { normalizePaginationPayload } from '../utils/pagination.js';
import type { PaginationResult, RetryOptions } from '../types.js';
import { ApiClientError, parseRetryAfterHeader, withRetry } from '../utils/retry.js';
import type { RequestBudget } from '../utils/budget.js';
import { stubReadResponse } from './stubData.js';

export interface ReadClientOptions {
    retry: RetryOptions;
    /** Optional shared run-wide upstream request ceiling. */
    budget?: RequestBudget;
}

export class ReadClient {
    private readonly baseUrl: string;
    private readonly apiKey: string;
    private readonly retry: RetryOptions;
    private readonly budget?: RequestBudget;
    private requestCount = 0;
    private readonly inRunCache = new Map<string, unknown>();

    constructor(options: ReadClientOptions) {
        this.baseUrl = getApiBaseUrl();
        this.apiKey = getApiKey();
        this.retry = options.retry;
        this.budget = options.budget;
    }

    get upstreamRequestCount(): number {
        return this.requestCount;
    }

    async get<T = unknown>(path: string, params?: Record<string, string>): Promise<T> {
        const cacheKey = this.cacheKey('GET', path, params);
        const cached = this.inRunCache.get(cacheKey);
        if (cached !== undefined) return cached as T;

        const result = await this.request<T>({ method: 'GET', url: path, params });
        this.inRunCache.set(cacheKey, result);
        return result;
    }

    async getPaginated(path: string, params?: Record<string, string>): Promise<PaginationResult> {
        const payload = await this.get<unknown>(path, params);
        return normalizePaginationPayload(payload);
    }

    private cacheKey(method: string, path: string, params?: Record<string, string>): string {
        const qs = params
            ? Object.keys(params)
                  .sort()
                  .map((k) => `${k}=${params[k]}`)
                  .join('&')
            : '';
        return `${method}:${path}?${qs}`;
    }

    private async request<T>(config: AxiosRequestConfig & { url: string }): Promise<T> {
        // Reserve a slot against the run-wide budget (throws when exhausted).
        // Checked after the in-run cache so cache hits are free.
        this.budget?.spend();

        if (isStubMode()) {
            this.requestCount++;
            return stubReadResponse(config.url, config.params as Record<string, string> | undefined) as T;
        }

        return withRetry(
            async () => {
                this.requestCount++;
                const url = `${this.baseUrl}${config.url}`;
                try {
                    const response = await axios.request<T>({
                        ...config,
                        url,
                        headers: {
                            'X-API-Key': this.apiKey,
                            Accept: 'application/json',
                            ...config.headers,
                        },
                        timeout: HTTP_TIMEOUT_MS.read,
                    });
                    return response.data;
                } catch (error) {
                    throw this.mapAxiosError(error);
                }
            },
            this.retry,
            (err) => err instanceof ApiClientError && (err.status === 429 || (err.status ?? 0) >= 500),
        );
    }

    private mapAxiosError(error: unknown): ApiClientError {
        if (!axios.isAxiosError(error)) {
            return new ApiClientError('Could not reach the data source.');
        }
        const ax = error as AxiosError<{ error?: { message?: string }; message?: string }>;
        const status = ax.response?.status;
        const bodyMsg = redactUpstream(
            ax.response?.data?.error?.message ?? ax.response?.data?.message ?? ax.message,
        );

        if (status === 429) {
            const retryAfterMs =
                parseRetryAfterHeader(ax.response?.headers?.['retry-after'] as string | undefined) ??
                parseRetryAfterHeader(ax.response?.headers?.['x-ratelimit-reset'] as string | undefined);
            const err = new ApiClientError(`Rate limited (429): ${bodyMsg}`, 429, 'rate_limited');
            err.retryAfterMs = retryAfterMs ?? undefined;
            return err;
        }

        if (status === 404) {
            return new ApiClientError(bodyMsg || 'List not found.', 404, 'not_found');
        }

        const low = (bodyMsg || '').toLowerCase();
        if (status === 401 || status === 403 || low.includes('private') || low.includes('protected')) {
            return new ApiClientError(bodyMsg || 'List is private or protected.', status, 'private');
        }

        if (status && status >= 400 && status < 500) {
            return new ApiClientError(bodyMsg || `Client error ${status}`, status, 'invalid');
        }

        if (status && status >= 500) {
            return new ApiClientError(bodyMsg || `Server error ${status}`, status);
        }

        return new ApiClientError('Could not reach the data source.');
    }
}

export function createReadClient(retry: RetryOptions, budget?: RequestBudget): ReadClient {
    return new ReadClient({ retry, budget });
}
