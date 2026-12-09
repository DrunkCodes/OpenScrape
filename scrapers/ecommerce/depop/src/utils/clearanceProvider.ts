import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

const WEB_BASE = 'https://www.depop.com';
const CHALLENGE_TITLE = /just a moment|checking your browser|attention required|verify you are human/i;
const BLOCKED_TITLE = /forbidden|access denied|request blocked/i;
const CACHE_TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 60_000;
const WARMUP_TIMEOUT_MS = 25_000;
const MAX_CONCURRENT_WARMUPS = 2;

export interface BrowserClearance {
    /** Cookie header captured from the warmed-up browser session. */
    cookie: string;
    /** User agent that the clearance cookie is bound to. */
    userAgent: string;
}

export interface ClearanceProviderOptions {
    getProxyUrl?: (sessionId?: string) => Promise<string | undefined>;
    country?: 'US' | 'UK' | 'AU';
    channel?: string;
    headless?: boolean;
    log?: (message: string) => void;
}

interface CacheEntry {
    clearance: BrowserClearance;
    obtainedAt: number;
}

const LOCALES: Record<string, { locale: string; timeZone: string }> = {
    US: { locale: 'en-US', timeZone: 'America/New_York' },
    UK: { locale: 'en-GB', timeZone: 'Europe/London' },
    AU: { locale: 'en-AU', timeZone: 'Australia/Sydney' },
};

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function proxySettings(raw: string | undefined): { server: string; username?: string; password?: string } | undefined {
    if (!raw) return undefined;
    const url = new URL(raw);
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    return {
        server: `${url.protocol}//${url.hostname}:${port}`,
        username: url.username ? decodeURIComponent(url.username) : undefined,
        password: url.password ? decodeURIComponent(url.password) : undefined,
    };
}

/**
 * Hybrid collection support.
 *
 * Cloudflare binds a clearance cookie to the exit IP and user agent that solved its
 * challenge. This provider runs a headless Chrome per proxy session just long enough
 * to obtain that cookie, caches it, and hands it to the standard HTTP client — which
 * then reuses the same session id (same exit IP) and user agent for every page.
 */
export class ClearanceProvider {
    private readonly options: ClearanceProviderOptions;
    private readonly locale: { locale: string; timeZone: string };
    private browser: Browser | null = null;
    private launching: Promise<Browser> | null = null;
    private readonly cache = new Map<string, CacheEntry>();
    private readonly failures = new Map<string, number>();
    private activeWarmups = 0;
    private readonly waiters: Array<() => void> = [];
    private loggedReady = false;
    private loggedUnavailable = false;

    constructor(options: ClearanceProviderOptions = {}) {
        this.options = options;
        this.locale = LOCALES[options.country ?? 'US'] ?? LOCALES.US;
    }

    private async launch(): Promise<Browser> {
        const preferred = this.options.channel ?? process.env.BROWSER_CHANNEL ?? 'chrome';
        const executablePath = process.env.APIFY_CHROME_EXECUTABLE_PATH;
        const attempts: Array<{ channel?: string; executablePath?: string }> = executablePath
            ? [{ executablePath }]
            : preferred
                ? [{ channel: preferred }, {}]
                : [{}];
        let lastError: unknown;

        for (const attempt of attempts) {
            try {
                return await chromium.launch({
                    ...attempt,
                    headless: this.options.headless ?? process.env.BROWSER_HEADLESS !== '0',
                    args: [
                        '--no-sandbox',
                        '--disable-dev-shm-usage',
                        '--disable-blink-features=AutomationControlled',
                    ],
                });
            } catch (error) {
                lastError = error;
            }
        }

        throw lastError instanceof Error ? lastError : new Error('Browser unavailable');
    }

    private async ensureBrowser(): Promise<Browser> {
        if (this.browser) return this.browser;
        if (!this.launching) {
            this.launching = this.launch()
                .then((browser) => {
                    this.browser = browser;
                    return browser;
                })
                .finally(() => {
                    this.launching = null;
                });
        }
        return this.launching;
    }

    private userAgent(browser: Browser): string {
        const major = browser.version().split('.')[0] || '131';
        return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
    }

    /** Bound the number of simultaneous browser contexts (memory). */
    private async limit<T>(work: () => Promise<T>): Promise<T> {
        while (this.activeWarmups >= MAX_CONCURRENT_WARMUPS) {
            await new Promise<void>((resolve) => this.waiters.push(resolve));
        }
        this.activeWarmups += 1;
        try {
            return await work();
        } finally {
            this.activeWarmups -= 1;
            this.waiters.shift()?.();
        }
    }

    /** Wait until the page is no longer a Cloudflare interstitial. */
    private async waitForPage(page: Page): Promise<void> {
        const deadline = Date.now() + WARMUP_TIMEOUT_MS;
        while (Date.now() < deadline) {
            let title = '';
            try {
                title = await page.title();
            } catch {
                title = '';
            }
            // A real page, or a hard block that no amount of waiting will clear.
            if (title && !CHALLENGE_TITLE.test(title)) return;
            await sleep(700);
        }
    }

    private async acquire(proxyUrl: string | undefined): Promise<BrowserClearance | null> {
        const browser = await this.ensureBrowser();
        const userAgent = this.userAgent(browser);
        let context: BrowserContext | null = null;

        try {
            context = await browser.newContext({
                proxy: proxySettings(proxyUrl),
                locale: this.locale.locale,
                timezoneId: this.locale.timeZone,
                viewport: { width: 1280, height: 800 },
                userAgent,
            });
            await context.addInitScript(() => {
                Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
            });

            const page = await context.newPage();
            await page.goto(`${WEB_BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await this.waitForPage(page);

            const title = await page.title().catch(() => '');
            if (!title || CHALLENGE_TITLE.test(title) || BLOCKED_TITLE.test(title)) return null;

            const cookies = await context.cookies(`${WEB_BASE}/`);
            // The same name can exist on both the host and the parent domain; send one.
            const byName = new Map<string, (typeof cookies)[number]>();
            for (const cookie of cookies) {
                if (!cookie.domain.endsWith('depop.com') || !cookie.value) continue;
                const existing = byName.get(cookie.name);
                if (!existing || cookie.domain.length > existing.domain.length) byName.set(cookie.name, cookie);
            }
            const header = [...byName.values()]
                .map((cookie) => `${cookie.name}=${cookie.value}`)
                .join('; ');

            return header ? { cookie: header, userAgent } : null;
        } catch {
            return null;
        } finally {
            await context?.close().catch(() => undefined);
        }
    }

    /** Cached clearance for this session, refreshing once when the source rejects it. */
    async get(sessionId: string, proxyUrl?: string): Promise<BrowserClearance | null> {
        const cached = this.cache.get(sessionId);
        if (cached && Date.now() - cached.obtainedAt < CACHE_TTL_MS) return cached.clearance;

        const blockedUntil = this.failures.get(sessionId);
        if (blockedUntil && blockedUntil > Date.now()) return null;

        return this.limit(async () => {
            const fresh = this.cache.get(sessionId);
            if (fresh && Date.now() - fresh.obtainedAt < CACHE_TTL_MS) return fresh.clearance;

            const url = proxyUrl ?? (await this.options.getProxyUrl?.(sessionId));
            const clearance = await this.acquire(url);

            if (clearance) {
                this.cache.set(sessionId, { clearance, obtainedAt: Date.now() });
                this.failures.delete(sessionId);
                if (!this.loggedReady) {
                    this.loggedReady = true;
                    this.options.log?.('Session warm-up complete');
                }
                return clearance;
            }

            this.failures.set(sessionId, Date.now() + FAILURE_TTL_MS);
            if (!this.loggedUnavailable) {
                this.loggedUnavailable = true;
                this.options.log?.('Session warm-up unavailable — using standard requests');
            }
            return null;
        });
    }

    /** Forget a cookie that the source rejected so the next attempt re-warms. */
    invalidate(sessionId: string): void {
        this.cache.delete(sessionId);
        this.failures.delete(sessionId);
    }

    async close(): Promise<void> {
        const browser = this.browser;
        this.browser = null;
        await browser?.close().catch(() => undefined);
    }
}
