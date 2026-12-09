/**
 * Realtor.com client — Chromium page fetch (Kasada-resistant).
 *
 * Realtor uses Kasada bot management. Pure HTTP (got-scraping / curl-impersonate)
 * returns 429 challenge pages. Like Zillow, we keep a long-lived Chromium
 * context on a sticky residential IP and navigate pages directly.
 *
 * Speed knobs:
 *   - single browser + reused context
 *   - block images/fonts/media
 *   - wait for __NEXT_DATA__ / listing markers, not full networkidle
 */

import {
    generateSessionId,
    playwrightProxy,
    type ProxyEnvConfig,
} from './proxy.js';

function isKasadaBlock(body: string): boolean {
    if (!body || body.length < 500) return true;
    return (
        body.includes('This is taking longer than usual') ||
        body.includes('robot check') ||
        body.includes('Checking your browser') ||
        body.includes('Just a moment') ||
        body.includes('Access Denied') ||
        body.includes('x-kpsdk') ||
        body.includes('KPSDK') ||
        body.includes('px-captcha')
    );
}

function hasListingContent(body: string): boolean {
    return (
        body.includes('__NEXT_DATA__') ||
        body.includes('BasePropertyCard') ||
        body.includes('property-id') ||
        body.includes('ldp') ||
        body.includes('HomeCard') ||
        body.includes('"property_id"') ||
        body.includes('realestateandhomes')
    );
}

const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export class RealtorClientError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'RealtorClientError';
    }
}

export interface RealtorClientOptions {
    proxyConfig?: ProxyEnvConfig | null;
    maxRetries?: number;
    requestTimeout?: number;
    poolSize?: number;
    log?: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
    useProxy?: boolean;
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

export class RealtorClient {
    private readonly proxyConfig: ProxyEnvConfig | null;
    private readonly maxRetries: number;
    private readonly requestTimeout: number;
    private readonly log?: RealtorClientOptions['log'];
    private readonly useProxy: boolean;

    private browser: any = null;
    private context: any = null;
    private page: any = null;
    private sessionId = '';
    private requestCount = 0;
    private blockCount = 0;
    private starting: Promise<void> | null = null;

    constructor(options: RealtorClientOptions = {}) {
        this.proxyConfig = options.proxyConfig ?? null;
        this.maxRetries = options.maxRetries ?? 4;
        this.requestTimeout = options.requestTimeout ?? 55_000;
        this.log = options.log;
        this.useProxy = options.useProxy !== false;
    }

    async init(): Promise<void> {
        await this.ensureBrowser();
    }

    private async ensureBrowser(forceNew = false): Promise<void> {
        if (this.starting) {
            await this.starting;
            if (!forceNew && this.page) return;
        }
        if (!forceNew && this.page) return;

        this.starting = (async () => {
            await this.closeBrowser();
            this.sessionId = generateSessionId('rp');
            this.log?.info(`Realtor browser start session=${this.sessionId.slice(0, 16)}…`);

            const { chromium } = await import('playwright');
            this.browser = await chromium.launch({
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-blink-features=AutomationControlled',
                    '--disable-gpu',
                    '--disable-extensions',
                    '--disable-http2',
                ],
            });

            const proxy =
                this.useProxy && this.proxyConfig
                    ? playwrightProxy(
                          this.proxyConfig,
                          this.proxyConfig.country ?? 'us',
                          this.sessionId,
                      )
                    : undefined;

            this.context = await this.browser.newContext({
                proxy,
                userAgent: UA,
                locale: 'en-US',
                viewport: { width: 1366, height: 900 },
                extraHTTPHeaders: {
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                ignoreHTTPSErrors: true,
            });

            this.page = await this.context.newPage();
            // Keep stylesheets — some bot walls depend on layout; drop heavy assets only
            await this.page.route('**/*', (route: any) => {
                const type = route.request().resourceType();
                if (type === 'image' || type === 'media' || type === 'font') {
                    return route.abort();
                }
                return route.continue();
            });

            // Warm homepage to establish Kasada session
            try {
                await this.page.goto('https://www.realtor.com/', {
                    waitUntil: 'domcontentloaded',
                    timeout: this.requestTimeout,
                });
                await sleep(2500);
                const warmHtml = await this.page.content();
                if (isKasadaBlock(warmHtml) && !hasListingContent(warmHtml)) {
                    this.log?.warning('Warmup still challenged — will retry on first fetch');
                } else {
                    this.log?.info('Realtor browser session ready');
                }
            } catch (err: any) {
                this.log?.warning(`Warmup navigation failed: ${err?.message ?? err}`);
            }
        })();

        try {
            await this.starting;
        } finally {
            this.starting = null;
        }
    }

    private async closeBrowser(): Promise<void> {
        try {
            await this.page?.close().catch(() => {});
        } catch {
            /* ignore */
        }
        try {
            await this.context?.close().catch(() => {});
        } catch {
            /* ignore */
        }
        try {
            await this.browser?.close().catch(() => {});
        } catch {
            /* ignore */
        }
        this.page = null;
        this.context = null;
        this.browser = null;
    }

    async fetchHtml(
        url: string,
        opts?: {
            headers?: Record<string, string>;
            referer?: string;
            searchParams?: Record<string, string | number | boolean | undefined | null>;
        },
    ): Promise<string> {
        const fullUrl = this.buildUrl(url, opts?.searchParams);
        let lastErr: Error | null = null;

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            try {
                await this.ensureBrowser(attempt > 1);
                if (!this.page) throw new Error('Browser not available');

                await this.page.goto(fullUrl, {
                    waitUntil: 'domcontentloaded',
                    timeout: this.requestTimeout,
                });

                // Wait for content / challenge clearance
                const deadline = Date.now() + 35_000;
                let html = '';
                while (Date.now() < deadline) {
                    html = await this.page.content();
                    if (!isKasadaBlock(html) && (hasListingContent(html) || html.length > 50_000)) {
                        break;
                    }
                    // Try waiting for NEXT_DATA specifically
                    try {
                        await this.page.waitForSelector('#__NEXT_DATA__, [data-testid="card-wrapper"], .BasePropertyCard', {
                            timeout: 3000,
                        });
                        html = await this.page.content();
                        if (hasListingContent(html)) break;
                    } catch {
                        await sleep(1200);
                    }
                }

                if (isKasadaBlock(html) && !hasListingContent(html)) {
                    this.blockCount += 1;
                    this.log?.warning(
                        `Kasada block (attempt ${attempt}/${this.maxRetries}) — rotating browser session`,
                    );
                    await this.closeBrowser();
                    await sleep(400 * attempt);
                    continue;
                }

                this.requestCount += 1;
                return html;
            } catch (err: any) {
                lastErr = err;
                this.log?.warning(`Fetch failed (attempt ${attempt}): ${err?.message ?? err}`);
                await this.closeBrowser();
                await sleep(500 * attempt);
            }
        }

        throw new RealtorClientError(
            `Request failed after ${this.maxRetries} retries: ${fullUrl}${lastErr ? ` (${lastErr.message})` : ''}`,
            fullUrl,
            undefined,
            false,
        );
    }

    async fetchJson<T = unknown>(
        url: string,
        opts?: {
            method?: string;
            body?: unknown;
            headers?: Record<string, string>;
            referer?: string;
            searchParams?: Record<string, string | number | boolean | undefined | null>;
        },
    ): Promise<T> {
        // Prefer extracting from HTML page for realtor endpoints
        const html = await this.fetchHtml(url, opts);
        const embedded = this.extractEmbeddedData(html);
        if (embedded.__NEXT_DATA__) return embedded.__NEXT_DATA__ as T;
        throw new RealtorClientError('No JSON payload in page', url, undefined, false);
    }

    async fetchPageData(
        url: string,
        opts?: {
            referer?: string;
            searchParams?: Record<string, string | number | boolean | undefined | null>;
        },
    ): Promise<{ html: string; embeddedData: Record<string, unknown> }> {
        const html = await this.fetchHtml(url, opts);
        return { html, embeddedData: this.extractEmbeddedData(html) };
    }

    private buildUrl(
        path: string,
        searchParams?: Record<string, string | number | boolean | undefined | null>,
    ): string {
        if (searchParams && Object.keys(searchParams).length > 0) {
            const url = new URL(path);
            for (const [key, value] of Object.entries(searchParams)) {
                if (value === undefined || value === null || value === '') continue;
                url.searchParams.set(key, String(value));
            }
            return url.toString();
        }
        return path;
    }

    private extractEmbeddedData(html: string): Record<string, unknown> {
        const data: Record<string, unknown> = {};
        const nextDataMatch = html.match(/__NEXT_DATA__[^>]*>([\s\S]*?)<\/script>/);
        if (nextDataMatch) {
            try {
                data.__NEXT_DATA__ = JSON.parse(nextDataMatch[1]);
            } catch {
                /* ignore */
            }
        }
        return data;
    }

    async dispose(): Promise<void> {
        await this.closeBrowser();
    }

    get totalRequests(): number {
        return this.requestCount;
    }
    get totalBlocks(): number {
        return this.blockCount;
    }
}
