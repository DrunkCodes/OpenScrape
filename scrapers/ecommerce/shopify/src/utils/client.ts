/**
 * Shopify store client — resilient store content retrieval with a fallback path.
 */

import { gotScraping } from 'got-scraping';

export class ShopifyApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'ShopifyApiError';
    }
}

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:134.0) Gecko/20100101 Firefox/134.0',
];

function randomUA(): string {
    return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

export interface ShopifyClientOptions {
    /**
     * Supplies a ready-to-use connection string for a single lookup, or
     * `undefined` to go direct.
     *
     * The value is treated as opaque and handed straight to the HTTP layer. This
     * is deliberate: connection strings from the platform must never be parsed
     * and rebuilt, because each provider encodes its own options in the
     * credentials (country and session suffixes, sticky modes, and so on).
     * Rebuilding one with another provider's convention silently breaks
     * authentication.
     */
    getProxyUrl?: () => string | undefined | Promise<string | undefined>;
}

async function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ShopifyClient {
    private readonly getProxyUrl?: ShopifyClientOptions['getProxyUrl'];
    private lastRequestAt = 0;
    private readonly minDelayMs = 150;
    private readonly jitterMs = 250;

    constructor(options: ShopifyClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
    }

    private async pace(): Promise<void> {
        const elapsed = Date.now() - this.lastRequestAt;
        const wait = this.minDelayMs + Math.floor(Math.random() * this.jitterMs) - elapsed;
        if (wait > 0) await sleep(wait);
        this.lastRequestAt = Date.now();
    }

    async fetchText(
        url: string,
        options: { referer?: string; timeout?: number; retries?: number } = {},
    ): Promise<string> {
        const { timeout = 15_000, retries = 2 } = options;

        for (let attempt = 1; attempt <= retries; attempt++) {
            await this.pace();
            const proxyUrl = this.getProxyUrl ? await this.getProxyUrl() : undefined;

            try {
                const response = await gotScraping({
                    url,
                    proxyUrl,
                    headers: {
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'en-US,en;q=0.9',
                        ...(options.referer ? { Referer: options.referer } : {}),
                    },
                    responseType: 'text',
                    timeout: { request: timeout },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                });

                const status = response.statusCode ?? 0;

                // A rejected connection is a configuration problem, not a
                // transient one — retrying only wastes time. Fail fast so the
                // run reports a connection problem instead of an empty result.
                if (status === 407) {
                    throw new ShopifyApiError('Connection authentication failed', url, 407);
                }

                if (status === 429 || status === 503 || status === 999 || status === 403) {
                    await sleep(500 * attempt);
                    continue;
                }

                if (status >= 400) {
                    throw new ShopifyApiError(`Request failed (HTTP ${status})`, url, status);
                }

                return response.body as string;
            } catch (error) {
                if (error instanceof ShopifyApiError) throw error;
                if (attempt >= retries) throw error;
                await sleep(400 * attempt);
            }
        }

        throw new ShopifyApiError('Request failed after retries', url);
    }

    async fetchViaJina(targetUrl: string): Promise<string | null> {
        const jinaUrl = `https://r.jina.ai/${targetUrl}`;
        const proxyUrl = this.getProxyUrl ? await this.getProxyUrl() : undefined;

        try {
            await this.pace();
            const response = await gotScraping({
                url: jinaUrl,
                method: 'GET',
                headers: {
                    Accept: 'text/html',
                    'User-Agent': randomUA(),
                    'X-Timeout': '15',
                    'X-Return-Format': 'html',
                },
                proxyUrl,
                responseType: 'text',
                timeout: { request: 20_000 },
                throwHttpErrors: false,
                followRedirect: true,
                retry: { limit: 0 },
            });

            const body = String(response.body ?? '');
            if (response.statusCode >= 400 || body.length < 100) return null;
            return body;
        } catch {
            return null;
        }
    }

    async smartFetch(
        url: string,
        options: { referer?: string; timeout?: number; minBodyLength?: number } = {},
    ): Promise<{ content: string; source: 'direct' | 'jina' }> {
        const { minBodyLength = 200 } = options;
        try {
            const html = await this.fetchText(url, options);
            if (html.length >= minBodyLength) {
                return { content: html, source: 'direct' };
            }
        } catch {
            // fallback
        }

        const jinaContent = await this.fetchViaJina(url);
        if (jinaContent && jinaContent.length >= minBodyLength) {
            return { content: jinaContent, source: 'jina' };
        }

        throw new ShopifyApiError('Could not fetch page', url, 403);
    }
}
