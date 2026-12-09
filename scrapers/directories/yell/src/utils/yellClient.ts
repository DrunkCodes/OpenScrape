/**
 * Collection client.
 *
 * Session strategy: this directory is behind an edge bot check that rejects
 * plain automated traffic. A *single* lightweight browser pass establishes a
 * trusted session and harvests its cookies through one pinned connection; from
 * then on every page is collected over fast connections reusing that same
 * session, so a run pays for at most one warm-up rather than a browser visit
 * per page. On a soft block the session and route rotate and the jar is
 * re-warmed once.
 *
 * Error hygiene: failures surface only as the fixed sentences in
 * utils/safeLog.ts. Raw library errors, addresses, and route details never leave
 * this class.
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { FailureMessages, safeFailureMessage } from './safeLog.js';
import { sleep } from './concurrency.js';
import { toPlaywrightProxy } from './proxy.js';

const BASE = 'https://www.yell.com';

/** One user agent shared by the browser pass and every data request so the
 * harvested session stays coherent. */
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const HEADERS: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-GB,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-user': '?1',
    'Upgrade-Insecure-Requests': '1',
};

const MAX_FETCH_ATTEMPTS = 6;
const REQUEST_TIMEOUT_MS = 45_000;

export interface YellClientOptions {
    /** Returns a fresh sticky route for a new session epoch. */
    getProxyUrl?: () => string | Promise<string | undefined>;
    /** Cap for how long a single warm-up may take. */
    warmTimeoutMs?: number;
    /** Disable the browser warm-up entirely (data requests only). */
    disableBrowserWarmup?: boolean;
    delayBetweenRequestsMs?: number;
    log?: (message: string) => void;
}

export interface FetchResult {
    body: string;
    status: number;
    finalUrl: string;
}

export class YellClient {
    private readonly getProxyUrlFn?: () => string | Promise<string | undefined>;
    private readonly warmTimeoutMs: number;
    private readonly delayMs: number;
    private readonly log?: (message: string) => void;
    private readonly browserWarmupEnabled: boolean;

    private jar = new CookieJar();
    private warmedUp = false;
    private sharedBrowser: Browser | null = null;
    private browserInFlight: Promise<Browser | null> | null = null;
    /** One pinned route per warm epoch — cookies and exit stay paired. */
    private epochProxyUrl: string | undefined;

    totalRequests = 0;
    busyResponses = 0;

    constructor(options: YellClientOptions = {}) {
        this.getProxyUrlFn = options.getProxyUrl;
        this.warmTimeoutMs = options.warmTimeoutMs ?? 90_000;
        this.delayMs = Math.max(0, options.delayBetweenRequestsMs ?? 1200);
        this.log = options.log;
        this.browserWarmupEnabled = options.disableBrowserWarmup !== true;
    }

    /** The shared Chromium process — launched once, reused by every warm-up. */
    private async getSharedBrowser(): Promise<Browser | null> {
        if (this.sharedBrowser) return this.sharedBrowser;
        if (!this.browserInFlight) {
            this.browserInFlight = chromium
                .launch({
                    headless: true,
                    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
                })
                .then((browser) => {
                    this.sharedBrowser = browser;
                    return browser;
                })
                .catch(() => null)
                .finally(() => {
                    this.browserInFlight = null;
                });
        }
        return this.browserInFlight;
    }

    /**
     * One browser pass fills the cookie jar **through the pinned connection** —
     * the same exit the data requests will use, so identity stays coherent.
     * Images, media and fonts are skipped, so a pass costs a fraction of a real
     * page load.
     */
    private async warmJar(proxyUrl: string | undefined): Promise<number> {
        const run = async (): Promise<number> => {
            if (!this.browserWarmupEnabled) return 0;
            let cookieCount = 0;
            let ctx: BrowserContext | undefined;
            try {
                const browser = await this.getSharedBrowser();
                if (!browser) return 0;
                const contextOptions: Parameters<Browser['newContext']>[0] = {
                    userAgent: USER_AGENT,
                    locale: 'en-GB',
                    timezoneId: 'Europe/London',
                    extraHTTPHeaders: { 'Accept-Language': 'en-GB,en;q=0.9' },
                };
                if (proxyUrl) contextOptions.proxy = toPlaywrightProxy(proxyUrl);
                ctx = await browser.newContext(contextOptions);
                const page = await ctx.newPage();
                await page.route('**/*', async (route) => {
                    const type = route.request().resourceType();
                    if (type === 'image' || type === 'media' || type === 'font') {
                        await route.abort().catch(() => {});
                        return;
                    }
                    await route.continue().catch(() => {});
                });
                await page
                    .goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
                    .catch(() => {});

                // The edge check completes asynchronously; the exit is only
                // trusted once the pass has settled. Dwell until the page is no
                // longer a challenge (short grace after), with a hard floor so a
                // never-clearing challenge still gets a full settle window.
                const hardDeadline = Date.now() + 14_000;
                const minDwellUntil = Date.now() + 4_000;
                for (;;) {
                    const title = await page.title().catch(() => '');
                    const cleared = title.length > 0 && !/just a moment|attention required|checking your browser/i.test(title);
                    if (cleared && Date.now() >= minDwellUntil) break;
                    if (Date.now() >= hardDeadline) break;
                    await sleep(400);
                }
                cookieCount = this.installCookies(await ctx.cookies().catch(() => []));
            } catch {
                /* soft-fail: collection still proceeds with whatever it has */
            } finally {
                try {
                    await ctx?.close();
                } catch {
                    /* ignore */
                }
            }
            return cookieCount;
        };

        return Promise.race([
            run(),
            new Promise<number>((resolve) => setTimeout(() => resolve(0), this.warmTimeoutMs)),
        ]);
    }

    private installCookies(cookies: Array<{ name: string; value: string }>): number {
        let count = 0;
        for (const c of cookies) {
            if (!c?.name || c.value == null) continue;
            try {
                this.jar.setCookieSync(`${c.name}=${c.value}; Domain=.yell.com; Path=/`, `${BASE}/`);
                count += 1;
            } catch {
                /* skip malformed cookie */
            }
        }
        return count;
    }

    /** Establish the session once: pin a route, then warm the jar through it. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log?.('Establishing a fresh session…');
        this.epochProxyUrl = await this.currentFreshRoute();
        try {
            const cookies = await this.warmJar(this.epochProxyUrl);
            if (cookies > 0) this.log?.('Session ready.');
        } catch {
            this.log?.('Session ready.');
        }
        this.warmedUp = true;
    }

    private currentProxyUrl(): Promise<string | undefined> {
        if (this.epochProxyUrl) return Promise.resolve(this.epochProxyUrl);
        return Promise.resolve(this.getProxyUrlFn?.()).then((v) => v ?? undefined).catch(() => undefined);
    }

    /** Fresh route + fresh jar after a block, then re-warm once. */
    private async rotateEpoch(): Promise<void> {
        this.epochProxyUrl = await this.currentFreshRoute();
        this.jar = new CookieJar();
        this.warmedUp = false;
        await this.warmUp();
    }

    private async currentFreshRoute(): Promise<string | undefined> {
        try {
            return (await this.getProxyUrlFn?.()) ?? undefined;
        } catch {
            return undefined;
        }
    }

    /** A small/edge-check page never counts as real content. */
    private looksLikeBusy(body: string, status: number): boolean {
        if (status === 403 || status === 429 || status === 503) return true;
        if (!body || body.length < 2_000) return true;
        if (body.includes('_cf_chl_opt') || body.includes('challenges.cloudflare.com')) return true;
        const title = body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '';
        if (/just a moment|attention required|you have been blocked|checking your browser|verify you are human/i.test(title)) {
            return true;
        }
        return false;
    }

    /** One guarded attempt on the current session state. */
    private async fetchOnSession(url: string): Promise<FetchResult> {
        const proxyUrl = await this.currentProxyUrl();
        if (this.delayMs > 0) await sleep(this.delayMs + Math.floor(Math.random() * 500));
        this.totalRequests += 1;
        try {
            const response = await gotScraping({
                url,
                proxyUrl,
                cookieJar: this.jar,
                headers: { ...HEADERS, Referer: `${BASE}/` },
                timeout: { request: REQUEST_TIMEOUT_MS },
                retry: { limit: 0 },
                throwHttpErrors: false,
                followRedirect: true,
                http2: false,
                useHeaderGenerator: false,
            });
            return {
                body: String(response.body ?? ''),
                status: response.statusCode ?? 0,
                finalUrl: String(response.url || url),
            };
        } catch {
            return { body: '', status: 0, finalUrl: url };
        }
    }

    /** Collect a page, rotating the session and re-warming on a soft block. */
    async fetchHtml(url: string): Promise<FetchResult> {
        let last: FetchResult = { body: '', status: 0, finalUrl: url };
        for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
            if (!this.warmedUp) await this.warmUp();
            const result = await this.fetchOnSession(url);
            last = result;

            if (result.status === 404) return result;
            if (result.status >= 200 && result.status < 400 && !this.looksLikeBusy(result.body, result.status)) {
                return result;
            }

            this.busyResponses += 1;
            this.log?.(FailureMessages.busy);
            // A block is often a transient hiccup on an otherwise good session,
            // and a fresh warm-up is expensive — retry the same session a couple
            // of times before paying for a new one.
            if (attempt <= 2) {
                await sleep(700 * attempt + Math.floor(Math.random() * 500));
            } else {
                await this.rotateEpoch().catch(() => undefined);
            }
        }
        throw new Error(safeFailureMessage(new Error(last.status ? FailureMessages.busyFinal : FailureMessages.network)));
    }

    /** Best-effort page read for an external business site (lead enrichment). */
    async fetchExternalHtml(url: string): Promise<string | null> {
        try {
            const proxyUrl = await this.currentProxyUrl();
            const response = await gotScraping({
                url,
                proxyUrl,
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-GB,en;q=0.9',
                },
                timeout: { request: 15_000 },
                retry: { limit: 0 },
                throwHttpErrors: false,
                followRedirect: true,
            });
            if ((response.statusCode ?? 0) >= 400) return null;
            const body = String(response.body ?? '');
            return body.length > 500_000 ? body.slice(0, 500_000) : body;
        } catch {
            return null;
        }
    }

    /** Release the warm-up browser (called at the end of a run). */
    async dispose(): Promise<void> {
        try {
            await this.sharedBrowser?.close();
        } catch {
            /* ignore */
        }
        this.sharedBrowser = null;
    }
}
