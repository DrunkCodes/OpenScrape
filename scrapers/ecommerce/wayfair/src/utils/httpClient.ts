import { load } from 'cheerio';
import type { ProxyConfiguration } from 'crawlee';
import { PlaywrightCrawler } from 'crawlee';
import type { Page } from 'playwright';
import { maybeSolveCaptchaAndReload } from '../captcha/httpIntegration.js';
import { isBotChallenge, wayfairHeaders } from './html.js';

export class WayfairFetchError extends Error {
  constructor(
    message: string,
    public readonly url: string,
    public readonly statusCode?: number,
    public readonly isBlocked = false,
  ) {
    super(message);
    this.name = 'WayfairFetchError';
  }
}

export type FetchProfile = 'default' | 'pdp';

export interface FetchHtmlOptions {
  country?: string;
  waitSelector?: string;
  timeoutMs?: number;
  maxRetries?: number;
  profile?: FetchProfile;
}

export interface WayfairHttpClientOptions {
  proxyConfiguration?: ProxyConfiguration;
  headless?: boolean;
  twoCaptchaApiKey?: string | null;
  log?: (message: string) => void;
}

const LAUNCH_ARGS = [
  '--disable-dev-shm-usage',
  '--disable-blink-features=AutomationControlled',
  '--no-sandbox',
  '--disable-gpu',
];

const PDP_BLOCKED = new Set(['image', 'media', 'font']);

async function blockPdpHeavyAssets(page: Page): Promise<void> {
  await page.route('**/*', (route) => {
    if (PDP_BLOCKED.has(route.request().resourceType())) {
      route.abort().catch(() => undefined);
    } else {
      route.continue().catch(() => undefined);
    }
  }).catch(() => undefined);
}

function pageHasUsefulContent(html: string): boolean {
  return (
    /w[0-9]{6,10}/i.test(html) ||
    /Rated .* out of 5 stars/i.test(html) ||
    /\$[\d,.]+/.test(html) ||
    /Wayfair Verified/i.test(html) ||
    /pdp\//i.test(html) ||
    /keyword\.php/i.test(html)
  );
}

function isRateLimitStatus(code: number): boolean {
  return code === 429 || code === 503;
}

function isTransientErrorMessage(msg: string): boolean {
  return /connection|net::|timeout|econnreset|closed|socket|enotfound|err_connection|err_timed/i.test(msg);
}

function retryBackoffMs(attempt: number, kind: 'rate' | 'transient'): number {
  if (kind === 'rate') {
    return Math.min(10000 * Math.pow(2, attempt - 1), 75000) + Math.random() * 6000;
  }
  return Math.min(5000 * attempt, 25000) + Math.random() * 4000;
}

export class WayfairHttpClient {
  private proxyConfiguration?: ProxyConfiguration;
  private headless: boolean;
  private twoCaptchaApiKey?: string | null;
  private log?: (message: string) => void;

  constructor(options: WayfairHttpClientOptions) {
    this.proxyConfiguration = options.proxyConfiguration;
    this.headless = options.headless ?? true;
    this.twoCaptchaApiKey = options.twoCaptchaApiKey;
    this.log = options.log;
  }

  getProxyConfiguration() {
    return this.proxyConfiguration;
  }

  isHeadless() {
    return this.headless;
  }

  getTwoCaptchaApiKey() {
    return this.twoCaptchaApiKey;
  }

  emitLog(message: string) {
    this.log?.(message);
  }

  async fetchHtml(url: string, options: FetchHtmlOptions = {}): Promise<string> {
    const {
      waitSelector,
      timeoutMs = 90_000,
      maxRetries = 5,
      profile = 'default',
    } = options;

    const isPdp = profile === 'pdp';
    const settleMs = isPdp ? 700 + Math.random() * 500 : 2000 + Math.random() * 1000;
    const selectorTimeoutMs = isPdp ? 12_000 : 22_000;
    const cookieTimeoutMs = isPdp ? 2500 : 4000;
    const handlerTimeoutSecs = Math.ceil(timeoutMs / 1000) + (isPdp ? 45 : 90);

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      let html = '';
      let statusCode = 0;
      let blocked = false;

      let runFailed = false;

      const crawler = new PlaywrightCrawler({
        proxyConfiguration: this.proxyConfiguration,
        maxConcurrency: 1,
        maxRequestRetries: 0,
        requestHandlerTimeoutSecs: handlerTimeoutSecs,
        launchContext: {
          launchOptions: { headless: this.headless, args: LAUNCH_ARGS },
          useIncognitoPages: true,
        },
        browserPoolOptions: {
          maxOpenPagesPerBrowser: 1,
          retireBrowserAfterPageCount: 1,
        },
        failedRequestHandler: ({ response }) => {
          runFailed = true;
          if (response?.status()) statusCode = response.status();
        },
        preNavigationHooks: [
          async ({ page }, gotoOptions) => {
            if (isPdp) await blockPdpHeavyAssets(page);
            await page.setViewportSize({ width: 1280, height: 720 });
            await page.addInitScript(() => {
              Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
            });
            await page.setExtraHTTPHeaders(wayfairHeaders('en-US'));
            gotoOptions.waitUntil = 'domcontentloaded';
            gotoOptions.timeout = timeoutMs;
          },
        ],
        requestHandler: async ({ page, response, log }) => {
          statusCode = response?.status() ?? 0;

          await page
            .locator('button:has-text("Accept"), #onetrust-accept-btn-handler, button[aria-label*="accept"]')
            .first()
            .click({ timeout: cookieTimeoutMs })
            .catch(() => undefined);

          await page.waitForTimeout(settleMs);

          if (waitSelector) {
            await page.waitForSelector(waitSelector, { timeout: selectorTimeoutMs }).catch(() => undefined);
          }

          if (!isPdp) {
            await page.evaluate(() => window.scrollBy(0, 600)).catch(() => undefined);
            await page.waitForTimeout(800);
          }

          html = await page.content();

          if (isBotChallenge(html)) {
            blocked = !pageHasUsefulContent(html);
            if (blocked) {
              this.log?.(`[Wayfair] Bot challenge detected (attempt ${attempt})`);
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
                if (!blocked) this.log?.('[2captcha] recovered after solve');
              }

              if (waitSelector) {
                await page.waitForSelector(waitSelector, { timeout: selectorTimeoutMs }).catch(() => undefined);
              }
              html = await page.content();
            }
          }

          if (isPdp) {
            await page.unroute('**/*').catch(() => undefined);
          }
        },
      });

      try {
        await crawler.run([{ url, uniqueKey: `${url}#${attempt}-${Date.now()}` }]);

        if (!html) {
          if (attempt < maxRetries) {
            if (isRateLimitStatus(statusCode)) {
              const backoff = retryBackoffMs(attempt, 'rate');
              this.log?.(`[Wayfair] HTTP ${statusCode}, backing off ${Math.round(backoff)}ms (attempt ${attempt}/${maxRetries})`);
              await new Promise(r => setTimeout(r, backoff));
              continue;
            }
            if (runFailed) {
              const backoff = retryBackoffMs(attempt, 'transient');
              this.log?.(`[Wayfair] No content (network/proxy error), retrying in ${Math.round(backoff)}ms (attempt ${attempt}/${maxRetries})`);
              await new Promise(r => setTimeout(r, backoff));
              continue;
            }
          }
          throw new WayfairFetchError('Empty response', url, statusCode || undefined);
        }

        const hasUseful = pageHasUsefulContent(html);

        if (blocked && !hasUseful) {
          throw new WayfairFetchError('Wayfair bot challenge', url, statusCode, true);
        }

        if (statusCode >= 400 && statusCode !== 404) {
          if (isRateLimitStatus(statusCode) && attempt < maxRetries) {
            const backoff = retryBackoffMs(attempt, 'rate');
            this.log?.(`[Wayfair] Got ${statusCode}, backing off ${Math.round(backoff)}ms (attempt ${attempt}/${maxRetries})`);
            await new Promise(r => setTimeout(r, backoff));
            continue;
          }
          throw new WayfairFetchError(`HTTP ${statusCode}`, url, statusCode);
        }

        return html;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        const errStr = (lastError.message || '').toLowerCase();
        const is429 = /429|too many requests|rate limit/.test(errStr)
          || (error instanceof WayfairFetchError && isRateLimitStatus(error.statusCode ?? 0));
        const isBlockedErr = error instanceof WayfairFetchError
          && (error.isBlocked || isRateLimitStatus(error.statusCode ?? 0));
        const isTransient = isTransientErrorMessage(errStr);

        if (attempt < maxRetries && (isBlockedErr || is429 || isTransient)) {
          const kind = (is429 || isBlockedErr) ? 'rate' : 'transient';
          const backoff = retryBackoffMs(attempt, kind);
          const label = kind === 'rate' ? 'rate limit' : 'network/proxy';
          this.log?.(`[Wayfair] Retrying after ${label} error (attempt ${attempt}/${maxRetries}), waiting ${Math.round(backoff)}ms`);
          await new Promise(r => setTimeout(r, backoff));
          continue;
        }
        throw error;
      } finally {
        await crawler.teardown().catch(() => undefined);
      }
    }

    throw lastError ?? new WayfairFetchError('Failed to fetch page', url);
  }

  async fetchCheerio(url: string, options: FetchHtmlOptions = {}) {
    const html = await this.fetchHtml(url, options);
    const $ = load(html);
    return { html, $ };
  }
}
