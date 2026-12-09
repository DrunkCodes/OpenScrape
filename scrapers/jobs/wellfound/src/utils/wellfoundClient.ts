/**
 * Collection client for Wellfound (AngelList Talent).
 *
 * Proven method (ported as-is from the LeadzKit-Web wellfound scraper):
 * - Chrome-grade TLS fingerprint via got-scraping (plain HTTP clients fail
 *   where fingerprinted requests succeed).
 * - Warm-up chain homepage → data page on ONE sticky proxy session, keeping
 *   the session cookies between hops.
 * - Challenge pages are SMALL (<5 KB); real pages are 100 KB+ and legitimately
 *   embed challenge scripts, so block detection requires a small body — never
 *   a bare keyword match.
 *
 * All thrown errors are structured; user-facing text is produced exclusively
 * by utils/safeLog.ts so hosts and parameters never reach logs or output.
 */

import { gotScraping, type OptionsInit, type Response } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';

const SITE_BASE = 'https://wellfound.com';
const DEFAULT_RETRIES = 10;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 1_000;

/**
 * Structured error for collection failures.
 * The message never contains a URL, host, or parameters.
 */
export class WellfoundClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'WellfoundClientError';
    }
}

export interface WellfoundClientOptions {
    /** Owner-configured proxy (local runs). */
    proxy?: ProxyEnvConfig;
    /** Externally supplied proxy URL supplier (Apify proxy on the platform). */
    getProxyUrl?: () => Promise<string | undefined>;
    /** Keep one sticky exit for the whole warm-up + collection chain. */
    stickySession?: boolean;
    timeout?: number;
    retries?: number;
    retryDelayMs?: number;
    log?: (message: string) => void;
}

const HEADERS: Record<string, string> = {
    Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'Accept-Language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'Upgrade-Insecure-Requests': '1',
};

export class WellfoundClient {
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly timeout: number;
    private readonly proxy?: ProxyEnvConfig;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly stickySession: boolean;
    private readonly log?: (message: string) => void;
    private cookieJar: CookieJar;
    private sessionId: string;
    private requestCount = 0;

    constructor(options: WellfoundClientOptions = {}) {
        this.retries = options.retries ?? DEFAULT_RETRIES;
        this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
        this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
        this.proxy = options.proxy;
        this.getProxyUrl = options.getProxyUrl;
        this.stickySession = options.stickySession ?? true;
        this.cookieJar = new CookieJar();
        this.sessionId = nextSessionId();
        this.log = options.log;
    }

    /**
     * Sticky session when asked (the warm-up chain must share one exit and one
     * cookie jar); fresh session per attempt otherwise.
     */
    private async nextProxyUrl(): Promise<string | undefined> {
        if (this.getProxyUrl) {
            try {
                return (await this.getProxyUrl()) ?? undefined;
            } catch {
                return undefined;
            }
        }
        if (!this.proxy) return undefined;
        return buildProxyUrl(this.proxy, {
            country: this.proxy.country,
            session: this.stickySession ? this.sessionId : nextSessionId(),
        });
    }

    private async baseOptions(extra?: OptionsInit): Promise<OptionsInit> {
        const proxyUrl = await this.nextProxyUrl();
        return {
            timeout: { request: this.timeout, connect: 10_000 },
            throwHttpErrors: false,
            responseType: 'text',
            headerGeneratorOptions: {
                browsers: [{ name: 'chrome', minVersion: 120, maxVersion: 129 }],
                devices: ['desktop'],
                operatingSystems: ['windows'],
            },
            http2: false,
            followRedirect: true,
            retry: { limit: 0 },
            ...(proxyUrl ? { proxyUrl } : {}),
            ...extra,
        };
    }

    private resetSession(): void {
        this.cookieJar = new CookieJar();
        this.sessionId = nextSessionId();
    }

    /**
     * Challenge pages are small (<5 KB). Real pages are 100 KB+ and carry the
     * same script tags, so a bare keyword match would misfire.
     */
    private looksLikeBlock(body: string): boolean {
        if (!body) return true;
        if (body.length >= 5_000) return false;
        const isChallenge =
            body.includes('captcha-delivery.com') ||
            body.includes('Please enable JS and disable any ad blocker') ||
            body.includes('Just a moment...') ||
            body.includes('challenge-platform') ||
            body.includes('challenges.cloudflare.com');
        return isChallenge;
    }

    /**
     * Race a collection attempt against the deadline. The thunk keeps got's
     * overload resolution out of the picture; T is asserted by the caller to
     * match the response shape produced by our fixed options (promise form,
     * never the stream form).
     */
    private async raceRequest<T>(send: () => unknown): Promise<T> {
        return await Promise.race([
            send() as PromiseLike<T>,
            new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('deadline exceeded')), this.timeout + 2_000),
            ),
        ]);
    }

    /**
     * Warm-up chain: homepage → data page, same sticky exit + cookie jar.
     * Establishes the session that the data page expects. Best-effort: any
     * failure here just means the next request starts cold.
     */
    async warmSession(): Promise<void> {
        const steps: { url: string; referer?: string; timeout: number }[] = [
            { url: `${SITE_BASE}/`, timeout: 20_000 },
            { url: `${SITE_BASE}/jobs`, referer: `${SITE_BASE}/`, timeout: 25_000 },
        ];
        for (const step of steps) {
            try {
                const response = await this.raceRequest<Response<string>>(
                    async () =>
                        gotScraping({
                            url: step.url,
                            ...(await this.baseOptions({
                                timeout: { request: step.timeout, connect: 10_000 },
                            })),
                            responseType: 'text' as const,
                            headers: { ...HEADERS, ...(step.referer ? { Referer: step.referer } : {}) },
                            cookieJar: this.cookieJar,
                        }),
                );
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');
                if (status >= 200 && status < 400 && !this.looksLikeBlock(body)) {
                    this.log?.('Session ready');
                } else {
                    // Keep going — a cold first hop still often succeeds on retry.
                    this.log?.('Warming connection…');
                }
            } catch {
                // Warm-up is best-effort.
            }
        }
    }

    /**
     * Fetch a page as HTML with retry + fresh session each attempt.
     */
    async fetchHtml(url: string, opts?: { warmup?: boolean; expect?: string }): Promise<string> {
        for (let attempt = 1; attempt <= this.retries; attempt += 1) {
            if (opts?.warmup && attempt === 1) {
                await this.warmSession();
            }
            try {
                const response = await this.raceRequest<Response<string>>(
                    async () =>
                        gotScraping({
                            url,
                            ...(await this.baseOptions()),
                            responseType: 'text' as const,
                            headers: HEADERS,
                            cookieJar: this.cookieJar,
                        }),
                );

                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 503 || status === 502) {
                    this.log?.(`Temporarily busy (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 1_000));
                    continue;
                }

                const blocked =
                    status >= 400 ||
                    this.looksLikeBlock(body) ||
                    (opts?.expect ? !body.includes(opts.expect) : false);

                if (blocked) {
                    this.log?.(`Temporary issue (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 1_000));
                    continue;
                }

                this.requestCount += 1;
                return body;
            } catch {
                this.log?.(`Connection failed — retrying (${attempt}/${this.retries})`);
                this.resetSession();
                await this.sleep(this.retryDelayMs * attempt);
            }
        }

        throw new WellfoundClientError(`Collection failed after ${this.retries} attempts.`, undefined, false);
    }

    /**
     * Fetch an external website's HTML (lead-details discovery from company
     * sites). Never used for the startup feed itself.
     */
    async fetchWebsiteHtml(url: string): Promise<string | null> {
        let target = url.trim();
        if (!target.startsWith('http')) target = `https://${target}`;
        if (target.includes('wellfound.com') || target.includes('angel.co')) return null;

        try {
            const response = await this.raceRequest<Response<string>>(
                async () =>
                    gotScraping({
                        url: target,
                        ...(await this.baseOptions({ timeout: { request: 15_000, connect: 8_000 } })),
                        responseType: 'text' as const,
                        headers: {
                            'User-Agent':
                                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                            'Accept-Language': 'en-US,en;q=0.9',
                        },
                    }),
            );

            if ((response.statusCode ?? 0) >= 400) return null;
            const body = String(response.body ?? '');
            this.requestCount += 1;
            return body.length > 500_000 ? body.slice(0, 500_000) : body;
        } catch {
            return null;
        }
    }

    get totalRequests(): number {
        return this.requestCount;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}
