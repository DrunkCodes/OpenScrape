import { load } from 'cheerio';
import type { ProxyConfiguration } from 'crawlee';
import { PlaywrightCrawler } from 'crawlee';
import type { AmazonCountryCode } from '../types.js';
import { getMarketplace } from '../config/countries.js';
import { maybeSolveCaptchaAndReload } from '../captcha/httpIntegration.js';
import { amazonHeaders, isBotChallenge, isNotFound } from './html.js';

export class AmazonFetchError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly isBlocked = false,
    ) {
        super(message);
        this.name = 'AmazonFetchError';
    }
}

export interface FetchHtmlOptions {
    country?: AmazonCountryCode;
    waitSelector?: string;
    timeoutMs?: number;
    maxRetries?: number;
}

export interface AmazonHttpClientOptions {
    proxyConfiguration?: ProxyConfiguration;
    headless?: boolean;
    twoCaptchaApiKey?: string | null;
    log?: (message: string) => void;
}

const LAUNCH_ARGS = [
    '--disable-dev-shm-usage',
    '--disable-blink-features=AutomationControlled',
    '--no-sandbox',
];

function pageHasUsefulContent(html: string): boolean {
    return (
        html.includes('data-asin=') ||
        html.includes('id="productTitle"') ||
        html.includes('data-component-type="s-search-result"') ||
        html.includes('data-hook="review"') ||
        html.includes('id="aod-offer"') ||
        html.includes('id="aod-offer-list"') ||
        html.includes('DealGridItem') ||
        html.includes('dcl-product-wrapper') ||
        html.includes('gridItemRoot')
    );
}

export class AmazonHttpClient {
    private proxyConfiguration?: ProxyConfiguration;
    private headless: boolean;
    private twoCaptchaApiKey?: string | null;
    private log?: (message: string) => void;

    constructor(options: AmazonHttpClientOptions) {
        this.proxyConfiguration = options.proxyConfiguration;
        this.headless = options.headless ?? true;
        this.twoCaptchaApiKey = options.twoCaptchaApiKey;
        this.log = options.log;
    }

    async fetchHtml(url: string, options: FetchHtmlOptions = {}): Promise<string> {
        const { country = 'US', waitSelector, timeoutMs = 60_000, maxRetries = 5 } = options;
        const marketplace = getMarketplace(country);
        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            let html = '';
            let statusCode = 0;
            let blocked = false;

            const crawler = new PlaywrightCrawler({
                proxyConfiguration: this.proxyConfiguration,
                maxConcurrency: 1,
                maxRequestRetries: 0,
                requestHandlerTimeoutSecs: Math.ceil(timeoutMs / 1000) + 90,
                launchContext: {
                    launchOptions: { headless: this.headless, args: LAUNCH_ARGS },
                    useIncognitoPages: true,
                },
                preNavigationHooks: [
                    async ({ page }, gotoOptions) => {
                        await page.setViewportSize({ width: 1366, height: 768 });
                        await page.addInitScript(() => {
                            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
                        });
                        await page.setExtraHTTPHeaders(amazonHeaders(marketplace.locale));
                        gotoOptions.waitUntil = 'domcontentloaded';
                        gotoOptions.timeout = timeoutMs;
                    },
                ],
                requestHandler: async ({ page, response, log }) => {
                    statusCode = response?.status() ?? 0;

                    await page
                        .locator('input#sp-cc-accept, button#sp-cc-accept, button:has-text("Accept")')
                        .first()
                        .click({ timeout: 3_000 })
                        .catch(() => undefined);

                    await page.waitForTimeout(1_500);

                    if (waitSelector) {
                        await page.waitForSelector(waitSelector, { timeout: 20_000 }).catch(() => undefined);
                    }

                    await page.evaluate(() => window.scrollBy(0, 400)).catch(() => undefined);
                    await page.waitForTimeout(800);

                    html = await page.content();

                    if (isBotChallenge(html)) {
                        blocked = !pageHasUsefulContent(html);
                        if (blocked) {
                            log.warning(`Bot challenge detected (attempt ${attempt}) for ${url}`);

                            const captchaLog = (message: string) => {
                                this.log?.(message);
                                log.info(message);
                            };

                            const { html: refreshedHtml, solved } = await maybeSolveCaptchaAndReload(page, url, html, {
                                twoCaptchaApiKey: this.twoCaptchaApiKey,
                                log: captchaLog,
                            });

                            html = refreshedHtml;
                            if (solved) {
                                blocked = isBotChallenge(html) && !pageHasUsefulContent(html);
                                if (!blocked) {
                                    log.info('[2captcha] page content recovered after captcha solve');
                                }

                                if (waitSelector) {
                                    await page.waitForSelector(waitSelector, { timeout: 20_000 }).catch(() => undefined);
                                }
                                html = await page.content();
                            }
                        }
                    }
                },
            });

            try {
                await crawler.run([{ url, uniqueKey: `${url}#${attempt}-${Date.now()}` }]);

                if (!html) {
                    throw new AmazonFetchError('Empty response', url, statusCode);
                }

                const hasUsefulContent = pageHasUsefulContent(html);

                if (blocked && !hasUsefulContent) {
                    throw new AmazonFetchError('Amazon bot challenge page', url, statusCode, true);
                }

                if (isNotFound(html)) {
                    throw new AmazonFetchError('Page not found', url, 404);
                }

                if (statusCode >= 400 && statusCode !== 404) {
                    if (statusCode === 503 && attempt < maxRetries) {
                        throw new AmazonFetchError(`HTTP ${statusCode}`, url, statusCode, true);
                    }
                    throw new AmazonFetchError(`HTTP ${statusCode}`, url, statusCode);
                }

                return html;
            } catch (error) {
                lastError = error instanceof Error ? error : new Error(String(error));
                const isBlockedError = error instanceof AmazonFetchError && (error.isBlocked || error.statusCode === 503);
                if (isBlockedError && attempt < maxRetries) {
                    await new Promise((r) => setTimeout(r, 2_000 * attempt));
                    continue;
                }
                throw error;
            }
        }

        throw lastError ?? new AmazonFetchError('Failed to fetch page', url);
    }

    async fetchCheerio(url: string, options: FetchHtmlOptions = {}) {
        const html = await this.fetchHtml(url, options);
        const $ = load(html);
        return { html, $ };
    }
}
