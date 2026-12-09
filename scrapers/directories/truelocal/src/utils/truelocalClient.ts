/**
 * Directory client: drives one lightweight page (heavy resources blocked)
 * through the configured residential proxy pool, with sticky sessions and
 * fresh-session rotation when the directory pushes back.
 *
 * Session discipline: a context holds one sticky identity. A blocked identity
 * is discarded and replaced by a brand-new one — a retry is genuinely a new
 * visitor, never a recycled session.
 */
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { looksBlocked } from './parse.js';

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

/** Jittered backoff between session rotations so a busy directory gets room. */
function backoffMs(attempt: number): number {
    return Math.min(20_000, 2_000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 1500);
}

export function buildSearchUrl(keyword: string, location: string, page: number): string {
    const params = new URLSearchParams({
        search_terms: keyword.trim(),
        geo_location_terms: location.trim(),
    });
    if (page > 1) params.set('page', String(page));
    return `https://www.truelocal.com.au/search?${params.toString()}`;
}

/** User-safe error: carries a status code, never a URL or host. */
export class TlClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'TlClientError';
    }
}

interface ProxyParts {
    server: string;
    username?: string;
    password?: string;
}

function parseProxyUrl(raw: string | undefined): ProxyParts | undefined {
    if (!raw) return undefined;
    try {
        const parsed = new URL(raw);
        const server = `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`;
        const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
        const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
        return { server, username, password };
    } catch {
        return undefined;
    }
}

export class TlClient {
    private readonly getProxyUrl?: () => string | undefined;
    private readonly freshProxyUrl?: () => string | undefined;
    private readonly log?: (m: string) => void;
    private browser: Browser | null = null;
    private context: BrowserContext | null = null;
    private page: Page | null = null;
    private contextProxyRaw: string | undefined;
    private pagesLoaded = 0;
    private pagesBlocked = 0;

    constructor(opts: {
        getProxyUrl?: () => string | undefined;
        freshProxyUrl?: () => string | undefined;
        log?: (m: string) => void;
    } = {}) {
        this.getProxyUrl = opts.getProxyUrl;
        this.freshProxyUrl = opts.freshProxyUrl;
        this.log = opts.log;
    }

    getStats(): { pagesLoaded: number; pagesBlocked: number } {
        return { pagesLoaded: this.pagesLoaded, pagesBlocked: this.pagesBlocked };
    }

    /** One-line, host-free breakdown for the owner's cost diagnostics. */
    formatTrafficReport(): string {
        const s = this.getStats();
        return `Traffic — ${s.pagesLoaded} page(s) collected, ${s.pagesBlocked} blocked visit(s) rotated.`;
    }

    private async ensureBrowser(): Promise<Browser> {
        if (this.browser) return this.browser;
        const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim() || undefined;
        this.browser = await chromium.launch({
            executablePath,
            headless: true,
            args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
        });
        return this.browser;
    }

    /** (Re)build the page on a sticky identity. */
    private async ensurePage(proxyRaw: string | undefined): Promise<Page> {
        if (this.page && this.context && this.contextProxyRaw === proxyRaw) return this.page;
        await this.closePage();
        const browser = await this.ensureBrowser();
        const proxy = parseProxyUrl(proxyRaw);
        this.context = await browser.newContext({
            userAgent:
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            locale: 'en-AU',
            timezoneId: 'Australia/Sydney',
            viewport: { width: 1366, height: 900 },
            ...(proxy ? { proxy } : {}),
        });
        // Keep the page light: markup and scripts only.
        await this.context.route('**/*', (route) => {
            const type = route.request().resourceType();
            if (type === 'image' || type === 'font' || type === 'media') return route.abort();
            return route.continue();
        });
        this.page = await this.context.newPage();
        this.contextProxyRaw = proxyRaw;
        return this.page;
    }

    private async closePage(): Promise<void> {
        if (this.page) await this.page.close().catch(() => undefined);
        if (this.context) await this.context.close().catch(() => undefined);
        this.page = null;
        this.context = null;
        this.contextProxyRaw = undefined;
    }

    async close(): Promise<void> {
        await this.closePage();
        if (this.browser) await this.browser.close().catch(() => undefined);
        this.browser = null;
    }

    /**
     * Load a directory/profile page. On a block the sticky identity is
     * discarded and a brand-new one takes over (up to `maxSessions`).
     */
    async fetchPage(url: string, opts: { maxSessions?: number; settleMs?: number } = {}): Promise<string> {
        const maxSessions = Math.max(1, opts.maxSessions ?? 4);
        const settleMs = opts.settleMs ?? 6000;
        let proxyRaw = this.getProxyUrl?.();
        let lastErr: Error | undefined;

        for (let attempt = 1; attempt <= maxSessions; attempt += 1) {
            const page = await this.ensurePage(proxyRaw);
            try {
                const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
                const status = response?.status() ?? 0;
                await page.waitForTimeout(settleMs);
                const title = await page.title().catch(() => '');
                const html = await page.content().catch(() => '');
                if (status === 404) throw new TlClientError('not found', 404);
                if (status === 429) throw new TlClientError('busy', 429, true);
                if (looksBlocked(html, title)) {
                    this.pagesBlocked += 1;
                    this.log?.('Access blocked — rotating to a fresh session…');
                    proxyRaw = this.freshProxyUrl?.() ?? this.getProxyUrl?.();
                    await this.closePage();
                    await sleep(backoffMs(attempt));
                    lastErr = new TlClientError('blocked', status || undefined, true);
                    continue;
                }
                this.pagesLoaded += 1;
                return html;
            } catch (error) {
                lastErr = error instanceof Error ? error : new Error(String(error));
                if (lastErr instanceof TlClientError && lastErr.statusCode === 404) throw lastErr;
                // Navigation failures also retire the identity — it may be burned.
                proxyRaw = this.freshProxyUrl?.() ?? this.getProxyUrl?.();
                await this.closePage();
                await sleep(backoffMs(attempt));
            }
        }
        throw lastErr ?? new TlClientError('Request failed', undefined, true);
    }
}
