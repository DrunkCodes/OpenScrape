/**
 * Read-only upstream HTTP client with reactive retry on status codes.
 * Auth is a single owner-set header; the provider is never surfaced.
 */

import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import {
    getApiBaseUrl,
    getApiKey,
    HTTP_TIMEOUT_MS,
    isStubMode,
    redactUpstream,
} from '../config/constants.js';
import type { RetryOptions } from '../types.js';
import { ApiClientError, parseRetryAfterHeader, withRetry } from '../utils/retry.js';

export interface ApiClientOptions {
    retry: RetryOptions;
}

export class ApiClient {
    private readonly baseUrl: string;
    private readonly apiKey: string;
    private readonly retry: RetryOptions;
    private requestCount = 0;

    constructor(options: ApiClientOptions) {
        this.baseUrl = getApiBaseUrl();
        this.apiKey = getApiKey();
        this.retry = options.retry;
    }

    get upstreamRequestCount(): number {
        return this.requestCount;
    }

    async get<T = unknown>(path: string, params?: Record<string, string>): Promise<T> {
        return this.request<T>({ method: 'GET', url: path, params });
    }

    private async request<T>(config: AxiosRequestConfig & { url: string }): Promise<T> {
        if (isStubMode()) {
            return this.stubResponse(config.url, config.params) as T;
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
            (err as ApiClientError & { retryAfterMs?: number }).retryAfterMs = retryAfterMs ?? undefined;
            return err;
        }

        if (status === 401 || status === 403) {
            const low = (bodyMsg || '').toLowerCase();
            if (low.includes('private') || low.includes('protected')) {
                return new ApiClientError(bodyMsg || 'Private or protected', status, 'private');
            }
            return new ApiClientError('Data source temporarily unavailable.', status, 'auth');
        }

        if (status === 404) {
            return new ApiClientError(bodyMsg || 'Not found', 404, 'not_found');
        }

        if (status && status >= 400 && status < 500) {
            return new ApiClientError(bodyMsg || `Client error ${status}`, status, 'invalid');
        }

        if (status && status >= 500) {
            return new ApiClientError(bodyMsg || `Server error ${status}`, status);
        }

        return new ApiClientError('Could not reach the data source.');
    }

    /**
     * Deterministic stub for local dev / tests when X_DATA_API_STUB=1.
     * Returns a fixed, newest-first page of tweets with stable snowflake IDs, so
     * a second monitor run with the first run's watermark yields zero new tweets.
     */
    private stubResponse(path: string, params?: Record<string, string>): unknown {
        if (path.includes('/search')) {
            if (params?.cursor) {
                return { data: [], pagination: { nextCursor: null, prevCursor: null } };
            }
            const query = params?.query ?? 'stub';
            const baseIso = Date.parse('2026-01-01T00:00:00.000Z');
            const ids = [
                '1900000000000000003',
                '1900000000000000002',
                '1900000000000000001',
            ];
            return {
                data: ids.map((id, i) => ({
                    id,
                    text: `Stub tweet ${id} matching ${query}`,
                    createdAt: new Date(baseIso - i * 60_000).toISOString(),
                    lang: 'en',
                    likeCount: 100 - i,
                    replyCount: 2,
                    retweetCount: 1,
                    quoteCount: 0,
                    bookmarkCount: 0,
                    viewCount: 1000 - i,
                    type: 'tweet',
                    replyTo: null,
                    hashtags: [],
                    mentions: [],
                    urls: [],
                    author: {
                        id: '2000000000000000001',
                        username: 'stub_user',
                        name: 'Stub User',
                        followerCount: 1000,
                        followingCount: 100,
                        isBlueVerified: false,
                        verified: false,
                        isProtected: false,
                    },
                })),
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        return { data: [] };
    }
}

export function createApiClient(retry: RetryOptions): ApiClient {
    return new ApiClient({ retry });
}
