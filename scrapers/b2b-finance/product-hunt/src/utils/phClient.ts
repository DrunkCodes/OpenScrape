/**
 * HTTP client wrapper for Product Hunt collection.
 * Ported from the proven LeadzKit method (Zillow/Google Maps client patterns):
 * rotating sessions, bounded retries, deadline racing, and fixed user-facing
 * failure text (never raw library errors — they embed hosts and parameters).
 */

import { gotScraping, type OptionsInit } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

const DEFAULT_RETRIES = 6;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 400;

/**
 * Structured error for collection failures. The message is always a fixed,
 * user-facing sentence — call sites must never append URLs or hostnames.
 */
export class PhClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'PhClientError';
    }
}

/** Minimal response shape we rely on (kept structural to stay library-agnostic). */
interface PhResponse {
    statusCode?: number;
    body?: unknown;
    headers?: unknown;
}

export interface PhClientOptions {
    getProxyUrl?: () => Promise<string | undefined> | string | undefined;
    timeout?: number;
    retries?: number;
    retryDelayMs?: number;
    log?: (message: string) => void;
}

export class PhClient {
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly timeout: number;
    private readonly getProxyUrl?: () => Promise<string | undefined> | string | undefined;
    private cookieJar = new CookieJar();
    private readonly log?: (message: string) => void;
    private requestCount = 0;

    constructor(options: PhClientOptions = {}) {
        this.retries = options.retries ?? DEFAULT_RETRIES;
        this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
        this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
    }

    /** Fresh proxy session each attempt — burned sessions must not be reused. */
    private async proxyUrl(): Promise<string | undefined> {
        if (!this.getProxyUrl) return undefined;
        return await this.getProxyUrl();
    }

    private resetSession(): void {
        this.cookieJar = new CookieJar();
    }

    private async raceRequest<T>(promise: Promise<T>): Promise<T> {
        return Promise.race([
            promise,
            new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('request deadline')), this.timeout + 2_000),
            ),
        ]) as Promise<T>;
    }

    private baseOptions(extra?: OptionsInit): OptionsInit {
        const options: OptionsInit = {
            timeout: { request: this.timeout, connect: 8_000 },
            throwHttpErrors: false,
            responseType: 'text',
            headerGeneratorOptions: {
                browsers: [{ name: 'chrome' }],
                devices: ['desktop'],
                operatingSystems: ['windows'],
            },
            http2: false,
            followRedirect: true,
            retry: { limit: 0 },
            cookieJar: this.cookieJar,
            ...extra,
        };
        return options;
    }

    /** True when a response body looks like an anti-bot interstitial. */
    private looksLikeBlock(body: string): boolean {
        if (!body || body.length < 400) return true;
        if (body.includes('Checking your browser') && body.includes('cf-chl')) return true;
        if (body.includes('Just a moment...') || body.includes('Attention Required')) return true;
        return false;
    }

    private async sleep(ms: number): Promise<void> {
        await new Promise((resolve) => setTimeout(resolve, ms));
    }

    /**
     * Fetch a page and return the response body as text.
     * Rotates the proxy session and retries transient failures with backoff.
     */
    async fetchText(url: string, opts?: { referer?: string }): Promise<string> {
        let lastStatus: number | undefined;

        for (let attempt = 1; attempt <= this.retries; attempt += 1) {
            const proxyUrl = await this.proxyUrl();
            const headers: Record<string, string> = {
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/atom+xml,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                ...(opts?.referer ? { Referer: opts.referer } : {}),
            };
            try {
                const response = (await this.raceRequest(
                    gotScraping({
                        url,
                        ...this.baseOptions(),
                        headers,
                        ...(proxyUrl ? { proxyUrl } : {}),
                    }),
                )) as PhResponse;

                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 503 || status === 502) {
                    lastStatus = status;
                    this.log?.(`Busy (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 300));
                    continue;
                }

                if (status >= 400 || this.looksLikeBlock(body)) {
                    lastStatus = status;
                    this.log?.(`Temporary issue (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 300));
                    continue;
                }

                this.requestCount += 1;
                return body;
            } catch {
                this.log?.(`Request failed — retrying (${attempt}/${this.retries})`);
                this.resetSession();
                await this.sleep(this.retryDelayMs * attempt);
            }
        }

        // Fixed user-facing sentence only — never the URL or host.
        if (lastStatus === 403 || lastStatus === 401) {
            throw new PhClientError('The data source refused this request temporarily.', lastStatus, false);
        }
        throw new PhClientError(
            'The collection request could not be completed after several attempts.',
            lastStatus,
            false,
        );
    }

    /**
     * Resolve where a launch's outbound link points (the real product website).
     * One lightweight request; a failed resolution is non-fatal (returns null).
     */
    async resolveRedirect(url: string): Promise<string | null> {
        const proxyUrl = await this.proxyUrl();
        try {
            const response = (await this.raceRequest(
                gotScraping({
                    url,
                    method: 'GET',
                    followRedirect: false,
                    throwHttpErrors: false,
                    responseType: 'text',
                    timeout: { request: 15_000, connect: 8_000 },
                    retry: { limit: 0 },
                    headerGeneratorOptions: {
                        browsers: [{ name: 'chrome', minVersion: 120, maxVersion: 129 }],
                        devices: ['desktop'],
                        operatingSystems: ['windows'],
                    },
                    headers: { 'Accept-Language': 'en-US,en;q=0.9' },
                    ...(proxyUrl ? { proxyUrl } : {}),
                }),
            )) as PhResponse;

            const location = (response.headers as { location?: unknown } | undefined)?.location;
            if (typeof location === 'string' && location.startsWith('http')) {
                this.requestCount += 1;
                return location;
            }
            return null;
        } catch {
            return null;
        }
    }

    /**
     * Fetch an external website's HTML (for lead detail discovery).
     * Best-effort: returns null on any failure; never throws.
     * Retries once with a fresh session — individual residential exits are
     * sometimes blocked by the target site, and one retry recovers most of them.
     */
    async fetchExternalHtml(url: string): Promise<string | null> {
        let target = url.trim();
        if (!target.startsWith('http')) target = `https://${target}`;
        // Never crawl the source platform itself through this path.
        if (/producthunt\.com/i.test(target)) return null;

        for (let attempt = 1; attempt <= 2; attempt += 1) {
            const proxyUrl = await this.proxyUrl();
            try {
                const response = (await this.raceRequest(
                    gotScraping({
                        url: target,
                        ...this.baseOptions({ timeout: { request: 15_000, connect: 8_000 } }),
                        headers: {
                            'User-Agent':
                                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                            'Accept-Language': 'en-US,en;q=0.9',
                        },
                        ...(proxyUrl ? { proxyUrl } : {}),
                    }),
                )) as PhResponse;

                const status = response.statusCode ?? 0;
                if (status >= 400) {
                    this.log?.(`Temporary issue (status ${status}) — retrying`);
                    continue;
                }
                const body = String(response.body ?? '');
                if (!body || body.length < 300) continue;
                this.requestCount += 1;
                return body.length > 500_000 ? body.slice(0, 500_000) : body;
            } catch {
                this.resetSession();
            }
        }
        return null;
    }

    get totalRequests(): number {
        return this.requestCount;
    }
}
