import { load } from 'cheerio';
import type { ProxyConfiguration } from 'crawlee';
import { PlaywrightCrawler } from 'crawlee';
import type { BrowserContext } from 'playwright';
import type { WalmartCountryCode } from '../types.js';
import { getMarketplace } from '../config/countries.js';
import { maybeSolveCaptchaAndReload } from '../captcha/httpIntegration.js';
import {
    WALMART_USER_AGENT,
    getWalmartLaunchOptions,
    hasListingProductsInHtml,
    hasWalmartListingJson,
    hasWalmartProductJson,
    isWalmartBlocked,
    loadWalmartProduct,
    pageHasWalmartContent,
    prepareWalmartPage,
    tryBypassWalmartChallenge,
    warmWalmartSession,
    // walmartProductUrl,
} from './walmart.js';

export class WalmartFetchError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly isBlocked = false,
        public readonly strategy?: string,
    ) {
        super(message);
        this.name = 'WalmartFetchError';
    }
}

export interface FetchHtmlOptions {
    country?: WalmartCountryCode;
    waitSelector?: string;
    timeoutMs?: number;
    maxRetries?: number;
    /** Force advanced PDP load strategy even for non-product URLs */
    useAdvancedLoad?: boolean;
    /** Skip random mobile context — improves cold-start PDP success */
    forceDesktop?: boolean;
}

export interface WalmartHttpClientOptions {
    proxyConfiguration?: ProxyConfiguration;
    headless?: boolean;
    twoCaptchaApiKey?: string | null;
    log?: (message: string) => void;
}

function defaultWalmartHeaders(locale: string) {
    return {
        'Accept-Language': `${locale},en;q=0.9`,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'User-Agent': WALMART_USER_AGENT,
        'Upgrade-Insecure-Requests': '1',
    };
}

export class WalmartHttpClient {
    private proxyConfiguration?: ProxyConfiguration;
    private headless: boolean;
    private twoCaptchaApiKey?: string | null;
    private log?: (message: string) => void;
    private sessionStorageState: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;
    private sessionWarmed = false;

    constructor(options: WalmartHttpClientOptions) {
        this.proxyConfiguration = options.proxyConfiguration;
        this.headless = options.headless ?? true;
        this.twoCaptchaApiKey = options.twoCaptchaApiKey;
        this.log = options.log;
    }

    /**
     * Warm Walmart session once per client: homepage + category browse, persist cookies
     * for subsequent PDP fetches (new browsers reuse storageState).
     */
    async warmSession(country: WalmartCountryCode = 'US'): Promise<void> {
        if (this.sessionWarmed) return;

        this.log?.('[walmart] warming session (homepage + category browse)...');
        const { browser } = await this.launchStealthBrowser(false);
        const context = await browser.newContext({
            userAgent: WALMART_USER_AGENT,
            viewport: { width: 1920, height: 1080 },
            extraHTTPHeaders: defaultWalmartHeaders(getMarketplace(country).locale),
        });
        const page = await context.newPage();

        try {
            await warmWalmartSession(page, country);
            this.sessionStorageState = await context.storageState();
            this.sessionWarmed = true;
            this.log?.('[walmart] session warm-up complete — cookies saved for PDP fetches');
        } finally {
            await page.close().catch(() => {});
            await context.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    }

    /**
     * Core fetch. For product detail pages, prefers advanced multi-strategy load.
     */
    async fetchHtml(url: string, options: FetchHtmlOptions = {}): Promise<string> {
        const {
            country = 'US',
            waitSelector,
            timeoutMs = 75_000,
            maxRetries = 4,
            useAdvancedLoad = true,
            forceDesktop = false,
        } = options;

        const marketplace = getMarketplace(country);
        const normalizedUrl = this.normalizeWalmartUrl(url, country);
        let lastError: Error | null = null;

        const isLikelyProduct = /\/ip\//.test(normalizedUrl) || /^\d{7,}$/.test(url.trim());

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            let html = '';
            let statusCode = 0;
            let blocked = false;
            let usedStrategy: string | undefined;

            try {
                if (isLikelyProduct && useAdvancedLoad) {
                    // Use direct Playwright + smart strategies for best Walmart success
                    const isMobileAttempt = forceDesktop ? false : Math.random() < 0.25;
                    const { browser } = await this.launchStealthBrowser(isMobileAttempt);
                    const context = await browser.newContext({
                        userAgent: isMobileAttempt ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' : WALMART_USER_AGENT,
                        viewport: isMobileAttempt ? { width: 390, height: 844 } : { width: 1920, height: 1080 },
                        extraHTTPHeaders: defaultWalmartHeaders(marketplace.locale),
                        storageState: this.sessionStorageState ?? undefined,
                    });
                    const page = await context.newPage();

                    try {
                        await prepareWalmartPage(page, country, isMobileAttempt);

                        const loaded = await loadWalmartProduct(page, normalizedUrl, country);
                        html = loaded.html;
                        usedStrategy = loaded.strategy;
                        let pageTitle = loaded.pageTitle || (await page.title().catch(() => ''));

                        blocked = isWalmartBlocked(html, pageTitle, loaded.pageUrl);

                        const hasJson = hasWalmartProductJson(html);
                        if (hasJson) {
                            blocked = false;
                            this.log?.(`[walmart] got __NEXT_DATA__ despite possible overlay, strategy=${usedStrategy}`);
                        }

                        if (blocked) {
                            this.log?.(`[walmart] blocked after strategy=${usedStrategy} (attempt ${attempt})`);
                        }

                        // Try captcha solve if needed
                        if (blocked || !pageHasWalmartContent(html)) {
                            const captchaLog = (message: string) => {
                                this.log?.(message);
                            };

                            const { html: refreshed } = await maybeSolveCaptchaAndReload(page, normalizedUrl, html, {
                                twoCaptchaApiKey: this.twoCaptchaApiKey,
                                log: captchaLog,
                            }).catch(() => ({ html, solved: false }));

                            html = refreshed;
                        }

                        // Always grab final content (defensive against __name / eval errors)
                        try {
                            html = await page.content();
                            pageTitle = await page.title().catch(() => pageTitle || '');
                        } catch (e) {
                            this.log?.(`[walmart] page.content() fallback after error: ${e}`);
                        }

                        if (!html || html.length < 200) {
                            html = loaded.html || html || '';
                        }

                        // Ultimate fallback: plain direct goto + content (bypass complex strategies if they caused evaluate issues)
                        if (!html || html.length < 500 || !hasWalmartProductJson(html)) {
                            try {
                                this.log?.('[walmart] attempting direct navigation fallback');
                                await page.goto(normalizedUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
                                await page.waitForTimeout(2000);
                                html = await page.content();
                            } catch {}
                        }

                        // Try behavioral bypass for "hold button" / checkbox challenges (aggressive)
                        if (isWalmartBlocked(html, await page.title().catch(() => ''), page.url())) {
                            const bypassed = await tryBypassWalmartChallenge(page).catch(() => false);
                            if (bypassed) {
                                await page.waitForTimeout(1800);
                                html = await page.content();
                                this.log?.('[walmart] challenge interaction attempted');
                            }
                        }

                        // Final scroll + wait for shell
                        await page.evaluate('() => window.scrollBy(0, 600)').catch(() => {});
                        await page.waitForTimeout(1200);

                        if (!html) html = await page.content();
                    } finally {
                        await page.close().catch(() => {});
                        await context.close().catch(() => {});
                        await browser.close().catch(() => {});
                    }
                } else {
                    // Standard Crawler path for search, category, deals, etc.
                    const navTimeoutMs = Math.max(timeoutMs, 90_000);
                    const crawler = new PlaywrightCrawler({
                        proxyConfiguration: this.proxyConfiguration,
                        maxConcurrency: 1,
                        maxRequestRetries: 1,
                        navigationTimeoutSecs: Math.ceil(navTimeoutMs / 1000),
                        requestHandlerTimeoutSecs: Math.ceil(timeoutMs / 1000) + 150,
                        launchContext: {
                            launchOptions: getWalmartLaunchOptions(this.headless),
                            useIncognitoPages: true,
                        },
                        preNavigationHooks: [
                            async (_ctx, gotoOptions) => {
                                gotoOptions.waitUntil = 'domcontentloaded';
                                gotoOptions.timeout = navTimeoutMs;
                            },
                            async ({ page }) => {
                                const useMobile = Math.random() < 0.3;
                                await prepareWalmartPage(page, country, useMobile);
                                await page.setExtraHTTPHeaders(defaultWalmartHeaders(marketplace.locale));
                            },
                        ],
                        requestHandler: async ({ page, response, log }) => {
                            statusCode = response?.status() ?? 0;

                            // Dismiss any cookie/consent banners quickly
                            await page
                                .locator('button:has-text("Accept"), [data-automation-id="agree-button"]')
                                .first()
                                .click({ timeout: 4_000 })
                                .catch(() => undefined);

                            await page.waitForTimeout(1200);

                            if (waitSelector) {
                                await page.waitForSelector(waitSelector, { timeout: 28_000 }).catch(() => undefined);
                            }

                            // Listing grids often lazy-load below the fold
                            for (const scrollY of [400, 900, 1400]) {
                                await page.evaluate(`() => window.scrollTo(0, ${scrollY})`).catch(() => {});
                                await page.waitForTimeout(450);
                            }

                            html = await page.content();

                            const title = await page.title();

                            if (isWalmartBlocked(html, title, page.url())) {
                                blocked = true;
                                log.warning(`[walmart] bot challenge detected (attempt ${attempt})`);

                                // Behavioral bypass first (fast)
                                const bypassed = await tryBypassWalmartChallenge(page).catch(() => false);
                                if (bypassed) {
                                    html = await page.content();
                                    log.info('[walmart] behavioral bypass succeeded in crawler path');
                                }

                                const captchaLog = (m: string) => {
                                    this.log?.(m);
                                    log.info(m);
                                };

                                const { html: refreshedHtml, solved } = await maybeSolveCaptchaAndReload(page, normalizedUrl, html, {
                                    twoCaptchaApiKey: this.twoCaptchaApiKey,
                                    log: captchaLog,
                                });

                                html = refreshedHtml;
                                if (solved) {
                                    blocked = isWalmartBlocked(html, await page.title(), page.url());
                                }
                            }
                        },
                    });

                    await crawler.run([{ url: normalizedUrl, uniqueKey: `${normalizedUrl}#${attempt}-${Date.now()}` }]);
                }

                if (!html) {
                    throw new WalmartFetchError('Empty response from Walmart', normalizedUrl, statusCode, false, usedStrategy);
                }

                const hasContent = pageHasWalmartContent(html);
                const hasJson = isLikelyProduct
                    ? hasWalmartProductJson(html)
                    : hasWalmartListingJson(html) || hasWalmartProductJson(html);

                if (blocked && !hasContent && !hasJson) {
                    throw new WalmartFetchError('Walmart bot challenge page', normalizedUrl, statusCode, true, usedStrategy);
                }

                // If we got the JSON data, treat as success even if visual block overlay
                if (hasJson) {
                    blocked = false;
                }

                if (statusCode >= 400 && statusCode !== 404) {
                    if ((statusCode === 503 || statusCode === 429) && attempt < maxRetries) {
                        const delay = 2500 * attempt;
                        this.log?.(`[walmart] HTTP ${statusCode} — retrying in ${delay}ms`);
                        await new Promise((r) => setTimeout(r, delay));
                        continue;
                    }
                    throw new WalmartFetchError(`HTTP ${statusCode}`, normalizedUrl, statusCode);
                }

                const listingOk = !isLikelyProduct && hasJson;
                if ((!hasContent && !listingOk) && attempt < maxRetries) {
                    // Transient empty shell — retry
                    await new Promise((r) => setTimeout(r, 1800 * attempt));
                    continue;
                }

                if (!isLikelyProduct && !hasListingProductsInHtml(html) && attempt < maxRetries) {
                    this.log?.('[walmart] listing page has no product cards — retrying');
                    await new Promise((r) => setTimeout(r, 2800 * attempt + Math.random() * 1200));
                    continue;
                }

                this.log?.(`[walmart] fetch success strategy=${usedStrategy || 'crawler'} ${normalizedUrl}`);
                return html;
            } catch (error) {
                lastError = error instanceof Error ? error : new Error(String(error));
                const message = (error as any)?.message ?? '';
                const isTransientBlock =
                    (error instanceof WalmartFetchError && (error.isBlocked || error.statusCode === 503 || error.statusCode === 429)) ||
                    /bot challenge|timeout|timed out|empty response/i.test(message);

                if (isTransientBlock && attempt < maxRetries) {
                    const delay = 2200 * attempt + Math.random() * 1500;
                    this.log?.(`[walmart] transient issue — retry ${attempt + 1}/${maxRetries} in ${Math.round(delay)}ms`);
                    await new Promise((r) => setTimeout(r, delay));
                    continue;
                }
                throw error;
            }
        }

        throw lastError ?? new WalmartFetchError('Failed to fetch Walmart page after retries', normalizedUrl);
    }

    async fetchCheerio(url: string, options: FetchHtmlOptions = {}) {
        const html = await this.fetchHtml(url, options);
        const $ = load(html);
        return { html, $ };
    }

    private normalizeWalmartUrl(url: string, country: WalmartCountryCode): string {
        if (url.startsWith('http')) return url;
        const base = country === 'CA' ? 'https://www.walmart.ca' : 'https://www.walmart.com';
        const path = url.startsWith('/') ? url : `/${url}`;
        return `${base}${path}`;
    }

    private async launchStealthBrowser(mobile = false) {
        // We use dynamic import to avoid top-level playwright requirement issues in some envs
        const { chromium } = await import('playwright');
        const browser = await chromium.launch(getWalmartLaunchOptions(this.headless, mobile));
        return { browser };
    }
}
