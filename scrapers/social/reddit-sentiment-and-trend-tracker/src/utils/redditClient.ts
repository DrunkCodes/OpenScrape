import { gotScraping } from 'got-scraping';
import { RedditAuthManager } from '../auth/redditAuth.js';
import type { RedditListingResponse } from './pagination.js';

const API_BASE = 'https://oauth.reddit.com';

export class FetchError extends Error {
    constructor(
        message: string,
        public readonly resourcePath: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'FetchError';
    }
}

export interface RedditClientOptions {
    auth: RedditAuthManager;
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

export interface RedditRequestOptions {
    method?: 'GET' | 'POST';
    searchParams?: Record<string, string | number | boolean | undefined | null>;
    form?: Record<string, string | number | boolean | undefined | null>;
    retryOnAuthFailure?: boolean;
}

export class RedditClient {
    private readonly auth: RedditAuthManager;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private rateLimitRemaining = 99;
    private rateLimitResetAtMs = 0;

    constructor(options: RedditClientOptions) {
        this.auth = options.auth;
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 3;
        this.log = options.log;
    }

    private buildUrl(path: string, searchParams?: RedditRequestOptions['searchParams']): string {
        const normalizedPath = path.startsWith('/') ? path : `/${path}`;
        const url = new URL(`${API_BASE}${normalizedPath}`);
        url.searchParams.set('raw_json', '1');

        for (const [key, value] of Object.entries(searchParams ?? {})) {
            if (value === undefined || value === null || value === '') continue;
            url.searchParams.set(key, String(value));
        }

        return url.toString();
    }

    private updateRateLimit(headers: Record<string, string | string[] | undefined>): void {
        const remaining = headers['x-ratelimit-remaining'];
        const reset = headers['x-ratelimit-reset'];
        if (typeof remaining === 'string') {
            const parsed = Number.parseFloat(remaining);
            if (!Number.isNaN(parsed)) this.rateLimitRemaining = parsed;
        }
        if (typeof reset === 'string') {
            const parsed = Number.parseFloat(reset);
            if (!Number.isNaN(parsed)) this.rateLimitResetAtMs = Date.now() + parsed * 1000;
        }
    }

    private async waitForRateLimit(): Promise<void> {
        if (this.rateLimitRemaining > 1) return;
        const waitMs = Math.max(0, this.rateLimitResetAtMs - Date.now()) + 250;
        if (waitMs <= 0) return;
        this.log?.(`Source busy — pausing ${Math.ceil(waitMs / 1000)}s`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    async request<T = unknown>(path: string, options: RedditRequestOptions = {}): Promise<T> {
        let authRetried = false;

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            await this.waitForRateLimit();
            const session = await this.auth.getSession();
            const proxyUrl = await this.getProxyUrl?.();
            const url = this.buildUrl(path, options.searchParams);

            try {
                const response = await gotScraping({
                    url,
                    method: options.method ?? 'GET',
                    headers: {
                        ...session.headers,
                        Authorization: `Bearer ${session.accessToken}`,
                        Accept: 'application/json',
                    },
                    form: options.form
                        ? Object.fromEntries(
                              Object.entries(options.form)
                                  .filter(([, value]) => value !== undefined && value !== null && value !== '')
                                  .map(([key, value]) => [key, String(value)]),
                          )
                        : undefined,
                    proxyUrl,
                    responseType: 'json',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    retry: { limit: 0 },
                });

                this.updateRateLimit(response.headers);

                if (response.statusCode === 401 && options.retryOnAuthFailure !== false && !authRetried) {
                    authRetried = true;
                    this.log?.('Session expired — reconnecting');
                    await this.auth.invalidate();
                    continue;
                }

                if (response.statusCode === 429 || response.statusCode === 503) {
                    const delay = 1000 * attempt;
                    this.log?.('Source busy — retrying shortly');
                    await new Promise((resolve) => setTimeout(resolve, delay));
                    continue;
                }

                if (response.statusCode && response.statusCode >= 400) {
                    throw new FetchError(
                        'Request failed',
                        path,
                        response.statusCode,
                        response.statusCode >= 500,
                    );
                }

                return response.body as T;
            } catch (error) {
                if (error instanceof FetchError) {
                    if (error.retryable && attempt < this.maxRetries) {
                        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
                        continue;
                    }
                    throw error;
                }

                if (attempt >= this.maxRetries) {
                    throw new FetchError('Request failed after retries', path);
                }
                await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
            }
        }

        throw new FetchError('Request failed after retries', path);
    }

    async getJson<T = unknown>(path: string, searchParams?: RedditRequestOptions['searchParams']): Promise<T> {
        return this.request<T>(path, { searchParams });
    }

    async getListing(path: string, searchParams?: RedditRequestOptions['searchParams']) {
        return this.getJson<RedditListingResponse>(path, searchParams);
    }
}
