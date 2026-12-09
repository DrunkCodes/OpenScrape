/**
 * Resilient page client.
 *
 * Reuses a small pool of sessions, rotates the outbound session on every failed
 * attempt, and rebuilds every failure into a fixed, user-facing message — raw
 * failures (addresses, hosts, parameters) are never surfaced to the caller.
 *
 * Parallel-safe: every load starts from its own clean cookie jar, so workers
 * running at the same time never share cookies.
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { CHALLENGE_MARKER, DEFAULT_TIMEOUT_MS, MAX_RETRIES, retryDelayMs } from '../config/constants.js';

export interface FetchOptions {
    maxAttempts?: number;
    /** Minimum acceptable response size (bytes). Defaults to the page-size guard. */
    minBytes?: number;
}

export interface ClientOptions {
    /** Returns a fresh session address when one is needed. */
    getProxyUrl?: () => Promise<string | undefined> | string | undefined;
    log?: (message: string) => void;
    /** Number of reusable sessions kept for parallel requests (default 4). */
    sessionPoolSize?: number;
}

export interface PageResult {
    body: string;
    finalUrl: string;
    statusCode: number;
    tookMs: number;
}

/** Raised for a temporary collection problem. Carries no internal details. */
export class PageUnavailableError extends Error {
    constructor() {
        super('The page could not be loaded right now.');
        this.name = 'PageUnavailableError';
    }
}

export class BookingClient {
    private readonly getProxyUrl?: ClientOptions['getProxyUrl'];
    private readonly log?: (message: string) => void;
    private readonly sessionPool: (string | null)[];
    private poolCursor = 0;
    /** Count of page loads attempted (for the run summary). */
    upstreamRequestCount = 0;

    constructor(options: ClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
        const size = Math.max(1, options.sessionPoolSize ?? 4);
        this.sessionPool = new Array(size).fill(null);
    }

    private async nextProxy(): Promise<string | undefined> {
        if (!this.getProxyUrl) return undefined;
        const slot = this.poolCursor % this.sessionPool.length;
        this.poolCursor += 1;
        const existing = this.sessionPool[slot];
        if (existing) return existing;
        try {
            const url = (await this.getProxyUrl()) ?? null;
            this.sessionPool[slot] = url;
            return url ?? undefined;
        } catch {
            return undefined;
        }
    }

    /** Drop the session that just failed so the next attempt gets a fresh one. */
    private rotateProxy(used?: string): void {
        if (!used) {
            this.sessionPool.fill(null);
            return;
        }
        for (let i = 0; i < this.sessionPool.length; i += 1) {
            if (this.sessionPool[i] === used) this.sessionPool[i] = null;
        }
    }

    /** Load a page, rotating the outbound session on every attempt. */
    async fetchPage(url: string, options: FetchOptions = {}): Promise<PageResult> {
        const maxAttempts = options.maxAttempts ?? MAX_RETRIES;
        const minBytes = options.minBytes ?? 0;
        // A fresh jar per load keeps parallel workers fully independent.
        let jar = new CookieJar();

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const proxyUrl = await this.nextProxy();
            const started = Date.now();
            this.upstreamRequestCount += 1;
            try {
                const res = await Promise.race([
                    gotScraping({
                        url,
                        proxyUrl,
                        cookieJar: jar,
                        headerGeneratorOptions: {
                            browsers: [{ name: 'chrome' }],
                            devices: ['desktop'],
                            operatingSystems: ['windows'],
                        },
                        responseType: 'text',
                        timeout: { request: DEFAULT_TIMEOUT_MS, connect: 8_000 },
                        throwHttpErrors: false,
                        followRedirect: true,
                        retry: { limit: 0 },
                        http2: false,
                    }),
                    new Promise<never>((_, reject) =>
                        setTimeout(() => reject(new Error('deadline')), DEFAULT_TIMEOUT_MS + 2_000),
                    ),
                ]);

                const body = typeof res.body === 'string' ? res.body : '';
                // The interstitial challenge is always tiny; a real page is large,
                // so the size guard is the primary signal and the marker is a
                // fallback for short responses only.
                const looksInterstitial = body.length < 6_000 && body.includes(CHALLENGE_MARKER);
                const usable = res.statusCode === 200 && body.length >= minBytes && !looksInterstitial;

                if (usable) {
                    return {
                        body,
                        finalUrl: typeof res.url === 'string' ? res.url : url,
                        statusCode: res.statusCode,
                        tookMs: Date.now() - started,
                    };
                }
                this.rotateProxy(proxyUrl);
                this.log?.(`Temporary issue — retrying (${attempt}/${maxAttempts})`);
            } catch {
                this.rotateProxy(proxyUrl);
                this.log?.(`Temporary issue — retrying (${attempt}/${maxAttempts})`);
            }
            // Jittered backoff so parallel workers never retry in lockstep.
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs(attempt)));
        }

        throw new PageUnavailableError();
    }

    /** Load a content-bearing page with the page-size guard applied. */
    fetchDocument(url: string, options: FetchOptions = {}): Promise<PageResult> {
        const minBytes = options.minBytes ?? 12_000;
        return this.fetchPage(url, { ...options, minBytes });
    }
}
