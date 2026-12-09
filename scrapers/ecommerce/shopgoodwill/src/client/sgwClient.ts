/**
 * Structured catalog client for ShopGoodwill marketplace data.
 *
 * Lightweight per-item collection with connection reuse, rotating
 * residential sessions, and automatic retry with backoff.
 * Never log or forward raw transport errors — wrap them in sanitized messages.
 */

import { gotScraping, type GotScraping, type OptionsInit } from 'got-scraping';
import { SgwApiError } from './errors.js';

const BASE_URL = 'https://buyerapi.shopgoodwill.com';

export interface SgwClientOptions {
    /**
     * Resolve the connection URL for a stable session seed.
     * A seed must map to the SAME exit for its whole lifetime — stable
     * sessions pass reliably, while per-request rotation trips the
     * source's IP reputation checks. Callers rotate the seed only when
     * a whole workflow attempt fails (the escape hatch).
     */
    getSessionUrl?: (seed: string) => string | undefined | Promise<string | undefined>;
    timeoutMs?: number;
    retries?: number;
    retryDelayMs?: number;
}

export class SgwClient {
    private readonly client: GotScraping;
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly getSessionUrl?: (seed: string) => string | undefined | Promise<string | undefined>;

    constructor(options: SgwClientOptions = {}) {
        this.retries = options.retries ?? 3;
        this.retryDelayMs = options.retryDelayMs ?? 2_000;
        this.getSessionUrl = options.getSessionUrl;

        const defaults: OptionsInit = {
            timeout: { request: options.timeoutMs ?? 30_000 },
            throwHttpErrors: false,
            responseType: 'text',
            headerGeneratorOptions: {
                browsers: [{ name: 'chrome', minVersion: 120 }],
                devices: ['desktop'],
                operatingSystems: ['windows'],
            },
        };

        this.client = gotScraping.extend(defaults);
    }

    private async resolveProxyUrl(seed = 'main'): Promise<string | undefined> {
        try {
            return await this.getSessionUrl?.(seed);
        } catch {
            return undefined;
        }
    }

    /**
     * POST JSON with a caller-chosen stable session.
     */
    async postJsonWithSession<T>(path: string, body: unknown, seed: string): Promise<T> {
        let lastError: Error | undefined;
        const bodyStr = JSON.stringify(body);

        for (let attempt = 0; attempt <= this.retries; attempt++) {
            if (attempt > 0) {
                await sleep(this.retryDelayMs * Math.pow(2, attempt - 1));
            }
            try {
                const proxyUrl = await this.resolveProxyUrl(seed);
                const response = await this.client.post(`${BASE_URL}${path}`, {
                    body: bodyStr,
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    },
                    responseType: 'text',
                    proxyUrl,
                } as OptionsInit);

                if (response.statusCode !== 200) {
                    const err = new SgwApiError(response.statusCode, path);
                    if (err.isRetryable && attempt < this.retries) {
                        lastError = err;
                        continue;
                    }
                    throw err;
                }

                try {
                    return JSON.parse(response.body) as T;
                } catch {
                    throw new SgwApiError(response.statusCode, path, 'unparseable response');
                }
            } catch (err) {
                if (err instanceof SgwApiError) {
                    if (!err.isRetryable || attempt >= this.retries) throw err;
                    lastError = err;
                    continue;
                }
                lastError = err as Error;
                if (attempt >= this.retries) throw lastError;
            }
        }

        throw lastError!;
    }

    /**
     * POST JSON and return the parsed structured response.
     * Retries transient failures with exponential backoff.
     */
    async postJson<T>(path: string, body: unknown): Promise<T> {
        let lastError: Error | undefined;
        const bodyStr = JSON.stringify(body);

        for (let attempt = 0; attempt <= this.retries; attempt++) {
            if (attempt > 0) {
                await sleep(this.retryDelayMs * Math.pow(2, attempt - 1));
            }
            try {
                const proxyUrl = await this.resolveProxyUrl();
                const response = await this.client.post(`${BASE_URL}${path}`, {
                    body: bodyStr,
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    },
                    responseType: 'text',
                    proxyUrl,
                } as OptionsInit);

                if (response.statusCode !== 200) {
                    const err = new SgwApiError(response.statusCode, path);
                    if (err.isRetryable && attempt < this.retries) {
                        lastError = err;
                        continue;
                    }
                    throw err;
                }

                try {
                    return JSON.parse(response.body) as T;
                } catch {
                    throw new SgwApiError(response.statusCode, path, 'unparseable response');
                }
            } catch (err) {
                if (err instanceof SgwApiError) {
                    if (!err.isRetryable || attempt >= this.retries) throw err;
                    lastError = err;
                    continue;
                }
                lastError = err as Error;
                if (attempt >= this.retries) throw lastError;
            }
        }

        throw lastError!;
    }

    /**
     * GET JSON with a caller-chosen stable session.
     * Retries transient failures with exponential backoff.
     */
    async getJson<T>(path: string, params?: Record<string, string>, sessionSeed = 'main'): Promise<T> {
        let lastError: Error | undefined;

        for (let attempt = 0; attempt <= this.retries; attempt++) {
            if (attempt > 0) {
                await sleep(this.retryDelayMs * Math.pow(2, attempt - 1));
            }
            try {
                const proxyUrl = await this.resolveProxyUrl(sessionSeed);
                const url = new URL(`${BASE_URL}${path}`);
                if (params) {
                    for (const [key, value] of Object.entries(params)) {
                        url.searchParams.set(key, value);
                    }
                }

                const response = await this.client.get(url.toString(), {
                    headers: { Accept: 'application/json' },
                    responseType: 'text',
                    proxyUrl,
                } as OptionsInit);

                if (response.statusCode !== 200) {
                    const err = new SgwApiError(response.statusCode, path);
                    if (err.isRetryable && attempt < this.retries) {
                        lastError = err;
                        continue;
                    }
                    throw err;
                }

                try {
                    return JSON.parse(response.body) as T;
                } catch {
                    throw new SgwApiError(response.statusCode, path, 'unparseable response');
                }
            } catch (err) {
                if (err instanceof SgwApiError) {
                    if (!err.isRetryable || attempt >= this.retries) throw err;
                    lastError = err;
                    continue;
                }
                lastError = err as Error;
                if (attempt >= this.retries) throw lastError;
            }
        }

        throw lastError!;
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
