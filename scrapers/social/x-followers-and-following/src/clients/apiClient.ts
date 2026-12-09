/**
 * Read-only data source HTTP client with reactive retry on status codes.
 *
 * Auth is an owner-only `X-API-Key` header sourced from an environment variable.
 * The upstream provider is never named; error messages are redacted before they
 * leave this module.
 */

import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import { getApiBaseUrl, getApiKey, HTTP_TIMEOUT_MS, isStubMode, redactUpstream } from '../config/constants.js';
import { normalizePaginationPayload } from '../utils/pagination.js';
import type { PaginationResult, RetryOptions } from '../types.js';
import { ApiClientError, parseRetryAfterHeader, withRetry } from '../utils/retry.js';

export interface ApiClientOptions {
    retry: RetryOptions;
}

export class ApiClient {
    private readonly baseUrl: string;
    private readonly apiKey: string;
    private readonly retry: RetryOptions;
    private requestCount = 0;
    private readonly inRunCache = new Map<string, unknown>();

    constructor(options: ApiClientOptions) {
        this.baseUrl = getApiBaseUrl();
        this.apiKey = getApiKey();
        this.retry = options.retry;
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
        if (isStubMode()) {
            return this.stubResponse(config.url, config.method ?? 'GET', config.params) as T;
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
            return new ApiClientError('Data source temporarily unavailable.', status, 'auth');
        }

        if (status === 404) {
            return new ApiClientError(bodyMsg || 'Not found', 404, 'not_found');
        }

        const low = (bodyMsg || '').toLowerCase();
        if (low.includes('private') || low.includes('protected')) {
            return new ApiClientError(bodyMsg || 'Private or protected', status, 'private');
        }

        if (status && status >= 400 && status < 500) {
            return new ApiClientError(bodyMsg || `Client error ${status}`, status, 'invalid');
        }

        if (status && status >= 500) {
            return new ApiClientError(bodyMsg || `Server error ${status}`, status);
        }

        return new ApiClientError('Could not reach the data source.');
    }

    /** Minimal deterministic stub for local dev when X_DATA_API_STUB=1. */
    private stubResponse(path: string, _method: string, params?: Record<string, string>): unknown {
        if (path.includes('/user/by-usernames')) {
            const names = (params?.usernames ?? 'stub_user').split(',').filter(Boolean);
            return {
                data: names.map((username, i) => ({
                    id: `200000000000000000${i + 1}`,
                    username: username.trim(),
                    name: `Stub User ${i + 1}`,
                    followerCount: 1000,
                    followingCount: 100,
                })),
            };
        }

        if (path.includes('/user/by-username')) {
            const username = params?.username ?? 'stub_user';
            return {
                data: {
                    id: '2000000000000000001',
                    username,
                    name: 'Stub User',
                    followerCount: 1000,
                    followingCount: 100,
                },
            };
        }

        if (path.includes('/user/by-ids')) {
            const users = String(params?.userIds ?? '2000000000000000001')
                .split(',')
                .filter(Boolean)
                .map((id, i) => ({
                    id: id.trim(),
                    username: `stub_user_${i}`,
                    name: `Stub User ${i}`,
                    followerCount: 500,
                    followingCount: 50,
                }));
            return { data: users };
        }

        if (path.includes('/user/by-id')) {
            const userId = params?.userId ?? '2000000000000000001';
            return {
                data: {
                    id: userId,
                    username: 'stub_user',
                    name: 'Stub User',
                    followerCount: 500,
                    followingCount: 50,
                },
            };
        }

        if (path.includes('/followers-list') || path.includes('/user/followers')) {
            return {
                data: [
                    {
                        id: '6000000000000000001',
                        username: 'follower_one',
                        name: 'Follower One',
                        followerCount: 500,
                        followingCount: 100,
                    },
                    {
                        id: '6000000000000000002',
                        username: 'follower_two',
                        name: 'Follower Two',
                        followerCount: 1200,
                        followingCount: 400,
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/following-list') || path.includes('/user/following')) {
            return {
                data: [
                    {
                        id: '7000000000000000001',
                        username: 'following_one',
                        name: 'Following One',
                        followerCount: 800,
                        followingCount: 200,
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/verified-followers')) {
            return {
                data: [
                    {
                        id: '8000000000000000001',
                        username: 'verified_fan',
                        name: 'Verified Fan',
                        followerCount: 5000,
                        isBlueVerified: true,
                        verified: true,
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/subscriptions')) {
            return {
                data: [
                    {
                        id: '9000000000000000001',
                        username: 'subscriber_one',
                        name: 'Subscriber One',
                        followerCount: 300,
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        return { data: [] };
    }
}

export function createApiClient(retry: RetryOptions): ApiClient {
    return new ApiClient({ retry });
}
