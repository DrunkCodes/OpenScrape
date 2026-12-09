import { load } from 'cheerio';
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import type { EbayCountryCode } from '../types.js';
import { getMarketplace, homepageUrl } from '../config/countries.js';
import {
    ebayHeaders,
    isNotFound,
    pageHasProductContent,
    pageHasSearchContent,
    pageHasSellerProfileContent,
} from './html.js';
import {
    ebayMaxRetriesForUrl,
    ebayRetryDelayMs,
    ebayStickyProxyOnRetry,
    isEbayBlocked,
    resolveEbayWarmPath,
} from './ebayHelpers.js';
import { buildProxyUrl, readProxyEnv, stickySessionIdForUrl } from './proxy.js';

export class EbayFetchError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly isBlocked = false,
    ) {
        super(message);
        this.name = 'EbayFetchError';
    }
}

export interface FetchHtmlOptions {
    country?: EbayCountryCode;
    /** Kept for API compatibility with feature callers; ignored for pure HTTP. */
    waitSelector?: string;
    timeoutMs?: number;
    maxRetries?: number;
    warmSession?: boolean;
    /** Extra pages to visit after homepage before the target (e.g. seller profile). */
    warmSteps?: string[];
    /** Explicit referer for the final request to the target URL. */
    referer?: string;
}

/** Minimal shape shared by Apify / Crawlee ProxyConfiguration. */
export interface ProxyUrlProvider {
    newUrl(sessionId?: string | number): Promise<string | undefined> | string | undefined;
}

export interface EbayHttpClientOptions {
    /** Apify Actor.createProxyConfiguration() result (or equivalent). */
    proxyConfiguration?: ProxyUrlProvider;
    /** Explicit rotating proxy URL getter (local / custom pools). */
    getProxyUrl?: () => string | undefined | Promise<string | undefined>;
    poolSize?: number;
    maxRetries?: number;
    log?: (message: string) => void;
}

interface SessionEntry {
    jar: CookieJar;
    /** Country this session was warmed for. */
    warmedCountry?: EbayCountryCode;
    warming: Promise<void> | null;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractTitle(html: string): string {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!match) return '';
    return match[1].replace(/\s+/g, ' ').trim();
}

function pageHasUsefulContent(html: string, url: string): boolean {
    if (url.includes('/sch/')) return pageHasSearchContent(html);
    if (url.includes('/usr/')) return pageHasSellerProfileContent(html);
    return pageHasProductContent(html);
}

function buildBrowserHeaders(locale: string, referer?: string): Record<string, string> {
    return {
        ...ebayHeaders(locale),
        'sec-ch-ua': '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': referer ? 'same-origin' : 'none',
        'sec-fetch-user': '?1',
        ...(referer ? { Referer: referer } : {}),
    };
}

/**
 * Pure-HTTP eBay client (got-scraping + cookie jars).
 * Replaces the previous PlaywrightCrawler-based client — no browser required.
 */
export class EbayHttpClient {
    private proxyConfiguration?: ProxyUrlProvider;
    private getProxyUrl?: EbayHttpClientOptions['getProxyUrl'];
    private poolSize: number;
    private maxRetriesDefault: number;
    private log?: (message: string) => void;
    private pool: SessionEntry[] = [];
    private nextPool = 0;
    private requestCount = 0;
    private proxyRoundRobin = 0;

    constructor(options: EbayHttpClientOptions = {}) {
        this.proxyConfiguration = options.proxyConfiguration;
        this.getProxyUrl = options.getProxyUrl;
        this.poolSize = Math.max(1, options.poolSize ?? 4);
        this.maxRetriesDefault = options.maxRetries ?? 5;
        this.log = options.log;
    }

    get totalRequests(): number {
        return this.requestCount;
    }

    private ensurePool(): void {
        while (this.pool.length < this.poolSize) {
            this.pool.push({ jar: new CookieJar(), warming: null });
        }
    }

    private pickEntry(): SessionEntry {
        this.ensurePool();
        const entry = this.pool[this.nextPool % this.pool.length];
        this.nextPool += 1;
        return entry;
    }

    private async resolveProxyUrl(url: string, attempt: number): Promise<string | undefined> {
        if (this.getProxyUrl) {
            const fromGetter = await this.getProxyUrl();
            if (fromGetter) return fromGetter;
        }

        if (this.proxyConfiguration) {
            const sessionId =
                attempt > 1 && ebayStickyProxyOnRetry()
                    ? stickySessionIdForUrl(url, `ebay_retry_${attempt}`)
                    : stickySessionIdForUrl(url, `ebay_${this.proxyRoundRobin++}`);
            const proxyUrl = await this.proxyConfiguration.newUrl(sessionId);
            if (proxyUrl) return proxyUrl;
        }

        const config = readProxyEnv();
        if (!config) return undefined;

        if (attempt > 1 && ebayStickyProxyOnRetry()) {
            return buildProxyUrl(config, stickySessionIdForUrl(url, `ebay_retry_${attempt}`));
        }

        return buildProxyUrl(
            config,
            stickySessionIdForUrl(url, `ebay_${Date.now().toString(36)}_${this.proxyRoundRobin++}`),
        );
    }

    private async requestOnce(
        targetUrl: string,
        jar: CookieJar,
        proxyUrl: string | undefined,
        locale: string,
        referer: string | undefined,
        timeoutMs: number,
    ): Promise<{ statusCode: number; body: string }> {
        const response = await gotScraping({
            url: targetUrl,
            proxyUrl,
            headers: buildBrowserHeaders(locale, referer),
            timeout: { request: timeoutMs },
            retry: { limit: 0 },
            throwHttpErrors: false,
            cookieJar: jar,
            useHeaderGenerator: false,
            followRedirect: true,
            http2: false,
        });

        return {
            statusCode: response.statusCode ?? 0,
            body: String(response.body ?? ''),
        };
    }

    private async warmSession(
        entry: SessionEntry,
        country: EbayCountryCode,
        warmSteps: string[],
        proxyUrl: string | undefined,
        timeoutMs: number,
    ): Promise<void> {
        if (entry.warming) return entry.warming;
        if (entry.warmedCountry === country) return;

        entry.warming = (async () => {
            const marketplace = getMarketplace(country);
            const home = homepageUrl(country);
            const locale = marketplace.locale;

            try {
                await this.requestOnce(home, entry.jar, proxyUrl, locale, undefined, Math.min(timeoutMs, 30_000));

                // Seed a light search so subsequent listing/search pages look more "normal".
                const searchSeed = `https://${marketplace.domain}/sch/i.html?_nkw=ebay&_ipg=60&_pgn=1`;
                await this.requestOnce(
                    searchSeed,
                    entry.jar,
                    proxyUrl,
                    locale,
                    home,
                    Math.min(timeoutMs, 30_000),
                );

                for (const step of warmSteps) {
                    await this.requestOnce(step, entry.jar, proxyUrl, locale, home, Math.min(timeoutMs, 40_000));
                }

                entry.warmedCountry = country;
            } catch (error) {
                entry.warmedCountry = undefined;
                throw error;
            } finally {
                entry.warming = null;
            }
        })();

        return entry.warming;
    }

    async fetchHtml(url: string, options: FetchHtmlOptions = {}): Promise<string> {
        const {
            country = 'US',
            timeoutMs = 45_000,
            warmSession = true,
        } = options;
        const maxRetries = options.maxRetries ?? ebayMaxRetriesForUrl(url) ?? this.maxRetriesDefault;
        const warmSteps = options.warmSteps ?? resolveEbayWarmPath(url, country);
        const marketplace = getMarketplace(country);
        const home = homepageUrl(country);
        const finalReferer = options.referer ?? warmSteps.at(-1) ?? home;

        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            const entry = this.pickEntry();
            const proxyUrl = await this.resolveProxyUrl(url, attempt);

            try {
                if (warmSession) {
                    try {
                        await this.warmSession(entry, country, warmSteps, proxyUrl, timeoutMs);
                    } catch {
                        this.log?.(`Session warm failed (attempt ${attempt}) — continuing to target`);
                        entry.warmedCountry = undefined;
                    }
                }

                const { statusCode, body: html } = await this.requestOnce(
                    url,
                    entry.jar,
                    proxyUrl,
                    marketplace.locale,
                    warmSession ? finalReferer : options.referer,
                    timeoutMs,
                );

                const pageTitle = extractTitle(html);
                const hasUsefulContent = pageHasUsefulContent(html, url);
                const blocked = isEbayBlocked(html, pageTitle) && !hasUsefulContent;

                if (statusCode === 429 || statusCode === 502 || statusCode === 503) {
                    lastError = new EbayFetchError(`HTTP ${statusCode}`, url, statusCode, true);
                    if (attempt < maxRetries) {
                        const delay = ebayRetryDelayMs(attempt - 1);
                        this.log?.(`Retry ${attempt}/${maxRetries} after ${delay}ms (HTTP ${statusCode})`);
                        entry.warmedCountry = undefined;
                        entry.jar = new CookieJar();
                        await sleep(delay);
                        continue;
                    }
                    throw lastError;
                }

                if (blocked || (statusCode >= 400 && statusCode !== 404 && !hasUsefulContent)) {
                    lastError = new EbayFetchError(
                        statusCode >= 400 ? `HTTP ${statusCode}` : 'eBay bot challenge page',
                        url,
                        statusCode || undefined,
                        true,
                    );
                    if (attempt < maxRetries) {
                        const delay = ebayRetryDelayMs(attempt - 1);
                        this.log?.(
                            `Retry ${attempt}/${maxRetries} after ${delay}ms (blocked / empty, sticky proxy)`,
                        );
                        entry.warmedCountry = undefined;
                        entry.jar = new CookieJar();
                        await sleep(delay);
                        continue;
                    }
                    throw lastError;
                }

                if (isNotFound(html, pageTitle, url) || statusCode === 404) {
                    throw new EbayFetchError('Page not found', url, 404);
                }

                if (!html || html.length < 200) {
                    lastError = new EbayFetchError('Empty response', url, statusCode, true);
                    if (attempt < maxRetries) {
                        entry.warmedCountry = undefined;
                        entry.jar = new CookieJar();
                        await sleep(ebayRetryDelayMs(attempt - 1));
                        continue;
                    }
                    throw lastError;
                }

                this.requestCount += 1;
                return html;
            } catch (error) {
                if (error instanceof EbayFetchError && error.statusCode === 404) {
                    throw error;
                }
                lastError = error instanceof Error ? error : new Error(String(error));
                const message = lastError.message.toLowerCase();
                const isRetryable =
                    error instanceof EbayFetchError
                        ? error.isBlocked ||
                          error.statusCode === 403 ||
                          error.statusCode === 503 ||
                          error.statusCode === 429 ||
                          error.statusCode === 502
                        : message.includes('timeout') ||
                          message.includes('econnreset') ||
                          message.includes('socket') ||
                          message.includes('proxy') ||
                          message.includes('403') ||
                          message.includes('blocked');

                if (isRetryable && attempt < maxRetries) {
                    const delay = ebayRetryDelayMs(attempt - 1);
                    this.log?.(`Retry ${attempt}/${maxRetries} after ${delay}ms (${lastError.message})`);
                    entry.warmedCountry = undefined;
                    entry.jar = new CookieJar();
                    await sleep(delay);
                    continue;
                }
                throw error;
            }
        }

        throw lastError ?? new EbayFetchError('Failed to fetch page', url);
    }

    async fetchCheerio(url: string, options: FetchHtmlOptions = {}) {
        const html = await this.fetchHtml(url, options);
        const $ = load(html);
        return { html, $ };
    }
}
