/**
 * Authenticated read client — authToken + user proxy (+ ct0 for X Chat).
 * Track B features only; no proactive rate limiting.
 */

import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import { getApiBaseUrl, getApiKey, HTTP_TIMEOUT_MS, isStubMode, redactUpstream } from '../config/constants.js';
import type { RetryOptions } from '../types.js';
import {
    ApiClientError,
    parseRetryAfterHeader,
    withRetry,
} from '../utils/retry.js';

export interface AuthClientOptions {
    authToken: string;
    ct0: string;
    userProxy: string;
    retry: RetryOptions;
}

export class AuthClient {
    private readonly baseUrl: string;
    private readonly apiKey: string;
    private readonly authToken: string;
    private readonly ct0: string;
    private readonly userProxy: string;
    private readonly retry: RetryOptions;
    private requestCount = 0;

    constructor(options: AuthClientOptions) {
        this.baseUrl = getApiBaseUrl();
        this.apiKey = getApiKey();
        this.authToken = options.authToken;
        this.ct0 = options.ct0;
        this.userProxy = options.userProxy;
        this.retry = options.retry;
    }

    get upstreamRequestCount(): number {
        return this.requestCount;
    }

    authQuery(extra?: Record<string, string>): Record<string, string> {
        return {
            authToken: this.authToken,
            proxy: this.userProxy,
            ...extra,
        };
    }

    authBody(extra?: Record<string, unknown>): Record<string, unknown> {
        return {
            authToken: this.authToken,
            proxy: this.userProxy,
            ...extra,
        };
    }

    authBodyWithCt0(extra?: Record<string, unknown>): Record<string, unknown> {
        const body = this.authBody(extra);
        if (this.ct0) body.ct0 = this.ct0;
        return body;
    }

    async get<T = unknown>(path: string, params?: Record<string, string>): Promise<T> {
        return this.request<T>({
            method: 'GET',
            url: path,
            params: { ...this.authQuery(), ...params },
        });
    }

    async post<T = unknown>(path: string, body?: Record<string, unknown>): Promise<T> {
        return this.request<T>({
            method: 'POST',
            url: path,
            data: this.authBody(body),
        });
    }

    async postWithCt0<T = unknown>(path: string, body?: Record<string, unknown>): Promise<T> {
        return this.request<T>({
            method: 'POST',
            url: path,
            data: this.authBodyWithCt0(body),
        });
    }

    private async request<T>(config: AxiosRequestConfig & { url: string }): Promise<T> {
        if (isStubMode()) {
            this.requestCount++;
            return this.stubResponse(
                config.url,
                config.method ?? 'GET',
                config.params as Record<string, string> | undefined,
                config.data as Record<string, unknown> | undefined,
            ) as T;
        }

        return withRetry(
            async () => {
                this.requestCount++;
                const url = `${this.baseUrl}${config.url}`;
                try {
                    const isPost = (config.method ?? 'GET').toUpperCase() === 'POST';
                    const response = await axios.request<T>({
                        ...config,
                        url,
                        headers: {
                            'X-API-Key': this.apiKey,
                            Accept: 'application/json',
                            ...(isPost ? { 'Content-Type': 'application/json' } : {}),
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
            return new ApiClientError(
                'Your X session/token is invalid or expired.',
                status,
                'auth_expired',
            );
        }

        if (status === 407) {
            return new ApiClientError(
                'Your proxy was rejected; check credentials.',
                status,
                'proxy',
            );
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

    private stubResponse(
        path: string,
        method: string,
        params?: Record<string, string>,
        body?: Record<string, unknown>,
    ): unknown {
        if (path.includes('/interaction/notifications')) {
            return {
                data: [
                    {
                        id: 'notif_stub_1',
                        type: 'favorite_notification_entry',
                        timestamp: new Date().toISOString(),
                        message: 'Stub notification',
                        users: [{ id: '123', username: 'fan_user', name: 'Fan User', followerCount: 100 }],
                        tweets: [{ id: '1000000000000000001', text: 'Stub tweet', type: 'tweet' }],
                    },
                ],
                pagination: { nextCursor: null, prevCursor: null },
            };
        }

        if (path.includes('/interaction/user-analytics')) {
            return {
                data: {
                    id: 'stub_user',
                    verified_follower_count: '5',
                    organic_metrics_time_series: [
                        {
                            timestamp: { iso8601_time: new Date().toISOString() },
                            metric_values: [
                                { metric_type: 'Impressions', metric_value: 100 },
                                { metric_type: 'Engagements', metric_value: 12 },
                                { metric_type: 'Follows', metric_value: 2 },
                            ],
                        },
                    ],
                },
            };
        }

        if (path.includes('/inbox-initial-state')) {
            return {
                conversations: [
                    {
                        id: '1000000000000000001-1000000000000000002',
                        type: 'ONE_TO_ONE',
                        participants: ['1000000000000000001', '1000000000000000002'],
                        lastMessageTime: new Date().toISOString(),
                        trusted: true,
                    },
                ],
                messages: [
                    {
                        id: 'dm_msg_1',
                        conversationId: '1000000000000000001-1000000000000000002',
                        senderId: '1000000000000000002',
                        text: 'Stub inbox message',
                        createdAt: new Date().toISOString(),
                    },
                ],
                users: [{ id: '1000000000000000002', username: 'dm_partner', name: 'DM Partner' }],
                inboxTimelines: {
                    trusted: { status: 'AT_END', min_entry_id: 'cursor_trusted' },
                    untrusted: { status: 'AT_END', min_entry_id: 'cursor_untrusted' },
                },
                cursor: 'stub_inbox_cursor',
            };
        }

        if (path.includes('/inbox-timeline-trusted') || path.includes('/inbox-timeline-untrusted')) {
            return { conversations: [], messages: [], users: [], status: 'AT_END', cursor: null };
        }

        if (path.includes('/interaction/conversation')) {
            const conversationId =
                params?.conversationId ??
                (body?.conversationId ? String(body.conversationId) : '1000000000000000001-1000000000000000002');
            return {
                messages: [
                    {
                        id: 'dm_conv_msg_1',
                        conversationId,
                        senderId: '1000000000000000002',
                        text: 'Stub conversation message',
                        createdAt: new Date().toISOString(),
                    },
                ],
                conversationInfo: {
                    id: conversationId,
                    type: 'ONE_TO_ONE',
                    participants: ['1000000000000000001', '1000000000000000002'],
                    lastMessageTime: new Date().toISOString(),
                    trusted: true,
                },
                hasMore: false,
            };
        }

        if (method === 'POST' && path.includes('/xchat/setup')) {
            return { data: { ok: true } };
        }

        if (method === 'POST' && path.includes('/xchat/history')) {
            const conversationId = body?.conversationId ?? '9003955120589863651:9876543210987654321';
            return {
                messages: [
                    {
                        id: 'enc_msg_1',
                        messageId: 'uuid-stub-1',
                        senderId: '9003955120589863651',
                        text: 'Stub encrypted message',
                        timestamp: Date.now(),
                        conversationId,
                    },
                ],
                hasMore: false,
                nextCursor: null,
            };
        }

        return { data: [] };
    }
}

export function createAuthClient(options: AuthClientOptions): AuthClient {
    return new AuthClient(options);
}
