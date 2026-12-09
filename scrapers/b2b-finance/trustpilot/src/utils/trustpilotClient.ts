/**
 * Collection client.
 *
 * Pages are read over a lightweight connection with a warm session cookie so a
 * run stays fast. When the site's connection challenge reappears, the session is
 * refreshed once and the page is retried on the same route. A fresh route is
 * used per retry so one slow path can never hold a run up.
 *
 * Error hygiene: failures surface only as the fixed sentences in
 * utils/safeLog.ts. Raw library errors, addresses, and route details never leave
 * this class.
 */
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { FailureMessages } from './safeLog.js';
import type { SessionCache } from './sessionCache.js';
import type { TrustpilotBrowser } from './trustpilotBrowser.js';

const BASE = 'https://www.trustpilot.com';

const BROWSER_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DOC_HEADERS: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
};

export interface TrustpilotClientOptions {
    /** Returns a route for a page attempt. */
    getProxyUrl: () => Promise<string | undefined>;
    /** Clears the connection challenge and hands back a fresh session cookie. */
    browser: TrustpilotBrowser;
    log: (message: string) => void;
    maxRetries?: number;
    /** Optional cross-run cache for the warm session cookie (skips the browser warm-up). */
    sessionCache?: SessionCache;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    /** True when the page came back as the connection challenge. */
    challenged: boolean;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A page that carries our structured data. */
export function hasUsableContent(body: string): boolean {
    return body.includes('__NEXT_DATA__') || body.includes('data-business-unit');
}

/** The connection-challenge interstitial is small and has a distinctive title. */
function isChallenge(status: number, body: string): boolean {
    if (status === 403 || status === 429) return true;
    if (!body) return true;
    if (/Verifying Connection|Verifying your connection/i.test(body)) return true;
    return false;
}

export class TrustpilotClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly browser: TrustpilotBrowser;
    private readonly log: (message: string) => void;
    private readonly maxRetries: number;
    private readonly sessionCache?: SessionCache;
    private cookies = '';
    private readonly dispatchers = new Map<string, ProxyAgent>();
    private lastRetryLogAt = 0;
    totalRequests = 0;
    challengeResponses = 0;

    constructor(options: TrustpilotClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.browser = options.browser;
        this.log = options.log;
        this.maxRetries = options.maxRetries ?? 4;
        this.sessionCache = options.sessionCache;
    }

    private dispatcherFor(proxyUrl: string | undefined): ProxyAgent | undefined {
        if (!proxyUrl) return undefined;
        const existing = this.dispatchers.get(proxyUrl);
        if (existing) return existing;
        const agent = new ProxyAgent(proxyUrl);
        this.dispatchers.set(proxyUrl, agent);
        return agent;
    }

    private logRetry(): void {
        const now = Date.now();
        if (now - this.lastRetryLogAt < 1_000) return;
        this.lastRetryLogAt = now;
        this.log(FailureMessages.busy);
    }

    /**
     * Establish a session once per run. A session saved by an earlier run is
     * reused as-is; if it turns out to be stale the first challenged response
     * triggers a fresh warm-up, so reuse can never fail a run.
     */
    async warmUp(): Promise<void> {
        if (this.cookies) return;
        const cached = await this.sessionCache?.load();
        if (cached) {
            this.cookies = cached;
            this.log('Saved session reused — skipping the browser warm-up.');
            return;
        }
        await this.establishSession();
    }

    /** One browser warm-up, remembered for later runs. */
    private async establishSession(): Promise<void> {
        const cookies = await this.browser.warmSession();
        if (!cookies) return;
        this.cookies = cookies;
        await this.sessionCache?.save(cookies);
    }

    /** Drop the session cookie so the next attempt establishes a fresh one. */
    private async refreshSession(): Promise<void> {
        this.cookies = '';
        await this.establishSession();
    }

    private async requestOnce(url: string): Promise<FetchResult | null> {
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        const headers: Record<string, string> = { ...DOC_HEADERS, Referer: `${BASE}/` };
        if (this.cookies) headers.Cookie = this.cookies;

        try {
            this.totalRequests += 1;
            const response = await undiciFetch(url, {
                headers,
                dispatcher: this.dispatcherFor(proxyUrl),
                redirect: 'follow',
                signal: AbortSignal.timeout(45_000),
            });
            const status = response.status;
            const body = await response.text();
            return { ok: !isChallenge(status, body), status, body, challenged: isChallenge(status, body) };
        } catch {
            // Deliberately swallow the raw error (it can carry the target address
            // or connection details). The caller sees a clean failure.
            return null;
        }
    }

    /**
     * Collect one page with retries. Refreshes the session once when the
     * connection challenge reappears. Throws a fixed, safe sentence on failure.
     */
    async fetchHtml(url: string): Promise<FetchResult> {
        if (!this.cookies) await this.warmUp();

        let lastStatus = 0;
        let refreshedOnce = false;

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const result = await this.requestOnce(url);
            if (result && result.ok && hasUsableContent(result.body)) {
                return result;
            }
            lastStatus = result?.status ?? 0;

            if (result?.challenged || !result) {
                this.challengeResponses += result?.challenged ? 1 : 0;
                if (!refreshedOnce) {
                    refreshedOnce = true;
                    this.logRetry();
                    await this.refreshSession();
                } else {
                    this.logRetry();
                    await sleep(500 + Math.floor(Math.random() * 500));
                }
                continue;
            }

            // Reachable but without usable content (empty / unexpected page).
            this.logRetry();
            await sleep(Math.min(600 * attempt, 2_500));
        }

        if (lastStatus === 404) throw new Error(FailureMessages.notFound);
        throw new Error(FailureMessages.busyFinal);
    }

    /** Release pooled connections. */
    async close(): Promise<void> {
        for (const agent of this.dispatchers.values()) {
            await agent.close().catch(() => undefined);
        }
        this.dispatchers.clear();
    }
}
