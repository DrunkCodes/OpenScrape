/**
 * Session warm-up.
 *
 * The directory sits behind a site-level connection challenge that a plain
 * request cannot pass. A single headless browser is started for a few seconds to
 * clear that challenge once per run and hand back the resulting session cookie;
 * everything after that is lightweight and fast. The browser is closed again
 * immediately so a 512 MB run stays comfortable.
 *
 * Never throws and never logs raw errors, addresses, or route details.
 */
import type { Browser } from 'playwright';
import { safeErrorMessage } from './safeLog.js';

const WARM_URL = 'https://www.trustpilot.com/';
const BROWSER_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CHALLENGE_TITLE = /verifying|just a moment|attention required|checking your browser/i;

/** The site sets this cookie as soon as the challenge is cleared. */
const SESSION_COOKIE = 'aws-waf-token';

export interface TrustpilotBrowserOptions {
    /** Returns a full proxy URL (with inline auth) or undefined for a direct connection. */
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

function toPlaywrightProxy(proxyUrl: string): { server: string; username?: string; password?: string } {
    try {
        const u = new URL(proxyUrl);
        const descriptor: { server: string; username?: string; password?: string } = {
            server: `${u.protocol}//${u.host}`,
        };
        if (u.username) descriptor.username = decodeURIComponent(u.username);
        if (u.password) descriptor.password = decodeURIComponent(u.password);
        return descriptor;
    } catch {
        return { server: proxyUrl };
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class TrustpilotBrowser {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;
    private inFlight: Promise<string> | null = null;

    constructor(options: TrustpilotBrowserOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
    }

    /**
     * Clear the connection challenge once and return the session cookie header.
     * Concurrent callers share the same warm-up.
     */
    async warmSession(): Promise<string> {
        if (this.inFlight) return this.inFlight;
        this.inFlight = this.doWarm();
        try {
            return await this.inFlight;
        } finally {
            this.inFlight = null;
        }
    }

    private async doWarm(): Promise<string> {
        let browser: Browser | null = null;
        try {
            const { chromium } = await import('playwright');
            const proxyUrl = await this.getProxyUrl().catch(() => undefined);
            browser = await chromium.launch({
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-gpu',
                    '--disable-blink-features=AutomationControlled',
                ],
            });
            const context = await browser.newContext({
                proxy: proxyUrl ? toPlaywrightProxy(proxyUrl) : undefined,
                userAgent: BROWSER_UA,
                locale: 'en-US',
                extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' },
            });
            const page = await context.newPage();
            await page.goto(WARM_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);

            // Give the challenge script a moment, then poll for the session
            // cookie. Checking often keeps the fixed cost of a warm-up small.
            const deadline = Date.now() + 30_000;
            while (Date.now() < deadline) {
                const cookies = await context.cookies().catch(() => []);
                if (cookies.some((cookie) => cookie.name === SESSION_COOKIE && cookie.value)) break;
                const title = await page.title().catch(() => '');
                if (title && !CHALLENGE_TITLE.test(title)) break;
                await sleep(300);
            }

            const cookies = await context.cookies().catch(() => []);
            const cookieHeader = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
            return cookieHeader;
        } catch (error) {
            this.log(safeErrorMessage(error, 'Temporary issue while establishing a session'));
            return '';
        } finally {
            await browser?.close().catch(() => undefined);
        }
    }

    async close(): Promise<void> {
        // The browser is closed after each warm-up, so there is nothing held open.
    }
}
