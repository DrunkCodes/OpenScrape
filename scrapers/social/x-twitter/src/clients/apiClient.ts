/**
 * Read-only upstream HTTP client with reactive retry on status codes.
 */

import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import { getApiBaseUrl, getApiKey, HTTP_TIMEOUT_MS, isStubMode, redactUpstream } from '../config/constants.js';
import { normalizePaginationPayload } from '../utils/pagination.js';
import type { PaginationResult, RetryOptions } from '../types.js';
import {
    ApiClientError,
    parseRetryAfterHeader,
    withRetry,
} from '../utils/retry.js';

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

    async post<T = unknown>(path: string, body?: Record<string, unknown>): Promise<T> {
        return this.request<T>({ method: 'POST', url: path, data: body });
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
            return this.stubResponse(config.url, config.method ?? 'GET', config.params, config.data) as T;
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
                            ...(config.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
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
            ax.response?.data?.error?.message ??
                ax.response?.data?.message ??
                ax.message,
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
        if (status === 403 || low.includes('private') || low.includes('protected')) {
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

    /** Minimal stub for local dev when X_DATA_API_STUB=1. */
    private stubResponse(
        path: string,
        method: string,
        params?: Record<string, string>,
        body?: unknown,
    ): unknown {
        if (path.includes('/search')) {
            const query = params?.query ?? 'stub';
            return {
                data: [
                    {
                        id: '1000000000000000001',
                        text: `Stub tweet for query: ${query}`,
                        createdAt: new Date().toISOString(),
                        lang: 'en',
                        likeCount: 10,
                        replyCount: 2,
                        retweetCount: 1,
                        quoteCount: 0,
                        bookmarkCount: 0,
                        viewCount: 100,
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
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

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

        if (method === 'POST' && path.includes('/tweet/translate')) {
            const b = body as Record<string, unknown> | undefined;
            return {
                data: {
                    tweetId: b?.tweetId,
                    translatedText: 'Texto de ejemplo traducido.',
                    targetLang: b?.dstLang,
                },
            };
        }

        if (path.includes('/user/tweets')) {
            const userId = params?.userId ?? 'stub';
            return {
                data: [
                    {
                        id: `300000000000000000${userId.slice(-1) || '1'}`,
                        text: `Stub timeline tweet for user ${userId}`,
                        createdAt: new Date().toISOString(),
                        lang: 'en',
                        likeCount: 5,
                        replyCount: 1,
                        retweetCount: 0,
                        type: 'tweet',
                        author: {
                            id: userId,
                            username: 'stub_user',
                            name: 'Stub User',
                        },
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/tweet/details-by-ids')) {
            const ids = (params?.ids ?? '').split(',').filter(Boolean);
            return {
                data: ids.map((id, i) => ({
                    id,
                    text: `Stub bulk tweet ${id}`,
                    createdAt: new Date().toISOString(),
                    likeCount: 10 + i,
                    replyCount: 2,
                    retweetCount: 1,
                    author: { id: '2000000000000000001', username: 'stub_user' },
                })),
            };
        }

        if (path.includes('/tweet/details')) {
            const tweetId = params?.tweetId ?? '1000000000000000001';
            return {
                data: {
                    tweet: {
                        id: tweetId,
                        text: `Stub root tweet ${tweetId}`,
                        createdAt: new Date().toISOString(),
                        likeCount: 42,
                        replyCount: 3,
                        retweetCount: 2,
                        type: 'tweet',
                        author: { id: '2000000000000000001', username: 'stub_user', name: 'Stub User' },
                    },
                    replies: params?.cursor
                        ? []
                        : [
                              {
                                  id: `${tweetId}_reply_1`,
                                  text: 'Stub reply',
                                  createdAt: new Date().toISOString(),
                                  likeCount: 2,
                                  type: 'reply',
                                  author: { id: '2000000000000000002', username: 'replier' },
                                  replyTo: { tweetId },
                              },
                          ],
                },
                pagination: { nextCursor: params?.cursor ? null : null, prevCursor: null },
            };
        }

        if (path.includes('/user/by-id') || path.includes('/user/by-ids')) {
            const userId = params?.userId ?? params?.userIds?.split(',')[0] ?? '2000000000000000001';
            const users = String(params?.userIds ?? userId)
                .split(',')
                .filter(Boolean)
                .map((id, i) => ({
                    id: id.trim(),
                    username: `stub_user_${i}`,
                    name: `Stub User ${i}`,
                    followerCount: 500,
                    followingCount: 50,
                }));
            return { data: users.length === 1 ? users[0] : users };
        }

        if (path.includes('/user/about-account')) {
            return {
                data: {
                    username: params?.username ?? 'stub_user',
                    accountBasedIn: 'Stub Country',
                    source: 'stub',
                },
            };
        }

        if (path.includes('/tweet/retweets')) {
            return {
                data: [
                    {
                        id: '4000000000000000001',
                        username: 'retweeter_one',
                        name: 'Retweeter One',
                        followerCount: 200,
                        followingCount: 80,
                    },
                    {
                        id: '4000000000000000002',
                        username: 'retweeter_two',
                        name: 'Retweeter Two',
                        followerCount: 1500,
                        followingCount: 300,
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/tweet/quotes')) {
            return {
                data: [
                    {
                        id: '5000000000000000001',
                        text: `Stub quote of ${params?.tweetId ?? 'tweet'}`,
                        createdAt: new Date().toISOString(),
                        likeCount: 8,
                        type: 'quote',
                        quotedTweetId: params?.tweetId ?? '1000000000000000001',
                        author: { id: '4000000000000000003', username: 'quoter_one', name: 'Quoter One' },
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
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

        if (path.includes('/user/friendship')) {
            return {
                data: {
                    subjectId: params?.subjectId,
                    targetId: params?.targetId,
                    follows: true,
                    followedBy: false,
                    isMutual: false,
                },
            };
        }

        if (path.includes('/list/details')) {
            const listId = params?.listId ?? '1234567890';
            return {
                data: {
                    id: listId,
                    name: 'Stub Watchlist',
                    description: 'A stub list for local testing.',
                    memberCount: 42,
                    mode: 'Public',
                },
            };
        }

        if (path.includes('/list/tweets')) {
            const listId = params?.listId ?? '1234567890';
            return {
                data: [
                    {
                        id: '1100000000000000001',
                        text: `Stub list tweet for ${listId}`,
                        createdAt: new Date().toISOString(),
                        likeCount: 4,
                        type: 'tweet',
                        author: { id: '111', username: 'listauthor', name: 'List Author' },
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/list/members') || path.includes('/list/followers')) {
            return {
                data: [
                    {
                        id: '1200000000000000001',
                        username: 'list_member',
                        name: 'List Member',
                        followerCount: 300,
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/community/details')) {
            const communityId = params?.communityId ?? 'comm_stub';
            return {
                data: {
                    id: communityId,
                    name: 'Stub Community',
                    description: 'Community for local testing.',
                    memberCount: 500,
                    topic: 'testing',
                },
            };
        }

        if (path.includes('/community/tweets')) {
            const communityId = params?.communityId ?? 'comm_stub';
            return {
                data: [
                    {
                        id: '1300000000000000001',
                        text: `Stub community tweet for ${communityId}`,
                        createdAt: new Date().toISOString(),
                        likeCount: 6,
                        type: 'tweet',
                        author: { id: '222', username: 'commember', name: 'Member' },
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/community/members')) {
            return {
                data: [
                    {
                        id: '1400000000000000001',
                        username: 'community_member',
                        name: 'Community Member',
                        followerCount: 150,
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/community/search')) {
            const query = params?.query ?? 'topic';
            return {
                data: [
                    {
                        id: 'stub_comm_1',
                        name: `Community about ${query}`,
                        description: 'Stub search result',
                        memberCount: 900,
                        topic: query,
                    },
                ],
            };
        }

        if (path.includes('/space/by-id')) {
            const spaceId = params?.spaceId ?? 'space_stub';
            return {
                data: {
                    id: spaceId,
                    title: 'Stub Space',
                    state: 'Ended',
                    createdAt: new Date().toISOString(),
                    participantCount: 120,
                    mediaKey: 'stub_media_key',
                    host: { id: '1500000000000000001', username: 'host_user', name: 'Host User' },
                    speakers: [{ id: '1500000000000000002', username: 'speaker_one', name: 'Speaker One' }],
                    topics: ['testing', 'spaces'],
                },
            };
        }

        if (path.includes('/space/stream-url')) {
            return {
                data: {
                    streamUrl: 'https://example.com/stub-stream.m3u8',
                    mediaKey: params?.mediaKey ?? 'stub_media_key',
                },
            };
        }

        return { data: [] };
    }
}

export function createApiClient(retry: RetryOptions): ApiClient {
    return new ApiClient({ retry });
}
