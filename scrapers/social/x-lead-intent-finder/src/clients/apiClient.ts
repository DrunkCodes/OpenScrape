/**
 * Read-only upstream HTTP client with reactive retry on status codes.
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

    /** Deterministic offline fixtures for X_DATA_API_STUB=1 — crafted to contain intent + topic signals. */
    private stubResponse(path: string, params?: Record<string, string>): unknown {
        const now = new Date().toISOString();
        const oldCreatedAt = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toUTCString();

        const stubAuthor = (idSuffix: string) => ({
            id: `20000000000000000${idSuffix}`,
            username: 'growth_founder',
            name: 'Growth Founder',
            description: 'Founder at a small SaaS. Currently evaluating a CRM after moving away from spreadsheets.',
            followerCount: 4200,
            followingCount: 380,
            statusesCount: 5100,
            isBlueVerified: true,
            verified: false,
            protected: false,
            location: 'Austin, TX',
            createdAt: oldCreatedAt,
        });

        const leadTweet = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
            id,
            text,
            createdAt: now,
            lang: 'en',
            likeCount: 24,
            replyCount: 6,
            retweetCount: 3,
            quoteCount: 1,
            bookmarkCount: 2,
            viewCount: 4200,
            type: 'tweet',
            hashtags: [],
            mentions: [],
            urls: [],
            author: stubAuthor('1'),
            ...extra,
        });

        if (path.includes('/search')) {
            const query = params?.query ?? 'CRM';
            // Vary ids per query so distinct search/hashtag/mention queries yield distinct tweets.
            let hash = 0;
            for (let i = 0; i < query.length; i++) hash = (hash * 31 + query.charCodeAt(i)) % 100000;
            const suffix = String(1000 + (hash % 8999)).padStart(4, '0');
            return {
                data: [
                    leadTweet(
                        `18100000000000${suffix}1`,
                        `Looking for a good CRM recommendation for a small startup — any alternative to hubspot that isn't too expensive? (${query})`,
                    ),
                    leadTweet(`18100000000000${suffix}2`, 'Just shipping features today, nothing to see here.', {
                        likeCount: 1,
                        viewCount: 30,
                    }),
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/user/by-usernames')) {
            const names = (params?.usernames ?? 'growth_founder').split(',').filter(Boolean);
            return {
                data: names.map((username, i) => ({ ...stubAuthor(String(i + 1)), username: username.trim() })),
            };
        }

        if (path.includes('/user/by-username')) {
            const username = params?.username ?? 'growth_founder';
            return { data: { ...stubAuthor('1'), username } };
        }

        if (path.includes('/user/by-ids') || path.includes('/user/by-id')) {
            const ids = String(params?.userIds ?? params?.userId ?? '2000000000000000001')
                .split(',')
                .filter(Boolean);
            const users = ids.map((id, i) => ({ ...stubAuthor(String(i + 1)), id: id.trim() }));
            return { data: users.length === 1 ? users[0] : users };
        }

        if (path.includes('/user/tweets')) {
            const userId = params?.userId ?? '2000000000000000001';
            return {
                data: [
                    leadTweet(
                        '1820000000000000001',
                        'Anyone know the best tool for managing sales leads? Struggling with our current CRM.',
                        { author: { ...stubAuthor('1'), id: userId } },
                    ),
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/tweet/details')) {
            const tweetId = params?.tweetId ?? '1810000000000000001';
            return {
                data: {
                    tweet: leadTweet(tweetId, 'Our competitor thread — what CRM do you all recommend?'),
                    replies: params?.cursor
                        ? []
                        : [
                              leadTweet(
                                  '1830000000000000001',
                                  'Honestly I want to switch from hubspot, it is too expensive for what we need. Any recommendation?',
                                  { type: 'reply', replyTo: { tweetId } },
                              ),
                          ],
                },
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/tweet/quotes')) {
            const tweetId = params?.tweetId ?? '1810000000000000001';
            return {
                data: [
                    leadTweet(
                        '1840000000000000001',
                        'Quoting this — we are also looking to buy a new CRM, current one is a nightmare.',
                        { type: 'quote', quotedTweetId: tweetId },
                    ),
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/list/tweets')) {
            return {
                data: [
                    leadTweet(
                        '1850000000000000001',
                        'Need help picking a CRM — what do you use for a 10 person sales team?',
                    ),
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/community/tweets')) {
            return {
                data: [
                    leadTweet(
                        '1860000000000000001',
                        'Best software for tracking leads? Looking for an alternative to our clunky CRM.',
                    ),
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
