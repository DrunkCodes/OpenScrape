/**
 * Directory collection client.
 *
 * Cookie pool + sticky residential exits (each worker keeps its exit until that
 * exit is refused, then rotates) + throttling + bounded retries inside a per-read
 * time budget. Every failure is rebuilt into a fixed user-facing sentence at this
 * single choke point — raw library errors, pages, or connection details never
 * reach logs.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import * as cheerio from 'cheerio';
import { nextSessionId } from './proxy.js';

/** Fixed, user-facing failure categories — never carries URLs or hosts. */
export type CollectionFailureKind = 'status' | 'timeout' | 'network' | 'blocked';

export class FindLawClientError extends Error {
    constructor(
        message: string,
        public readonly kind: CollectionFailureKind,
        public readonly statusCode?: number,
    ) {
        super(message);
        this.name = 'FindLawClientError';
    }
}

const HEADERS: Record<string, string> = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
    'Upgrade-Insecure-Requests': '1',
};

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface FindLawClientOptions {
    /** Root of the collection target. Overridable so tests can measure work offline. */
    baseUrl?: string;
    /** Fallback exit builder, used only when no session-aware builder is given. */
    getProxyUrl?: () => string | undefined | Promise<string | undefined>;
    /** Returns the exit a *named* worker or visit is holding, so it is paid for once and reused. */
    getProxyUrlForSession?: (sessionId: string) => string | undefined | Promise<string | undefined>;
    maxRetries?: number;
    poolSize?: number;
    delayBetweenRequestsMs?: number;
    /** Timeout for one page request. A page through a residential exit is either quick or dead. */
    requestTimeoutMs?: number;
    /** Timeout for establishing a session. */
    warmTimeoutMs?: number;
    /**
     * Hard ceiling on one read, retries included. A page that cannot be read
     * within this budget is reported as a failure instead of holding a worker
     * for minutes — measured against real exits, a slow read costs the whole run.
     */
    readBudgetMs?: number;
    /**
     * Most requests allowed in flight at any moment. Defaults to twice the exit
     * pool, so an exit serves at most two requests at once. Measured on live
     * exits: a modest amount of parallelism per exit is fastest, while pushing
     * far more work at the gateway than it has exits makes every read stall
     * until it times out — slower than queueing, and it costs rows their data.
     */
    maxInFlight?: number;
    log?: (message: string) => void;
}

interface PoolEntry {
    jar: CookieJar;
    /** The exit this worker is holding; sticky until the exit is refused. */
    sessionId: string;
    warming: Promise<void> | null;
    /** True once the session is established — never re-establish on every read. */
    warmed: boolean;
    lastRequestTime: number;
}

const DEFAULT_BASE_URL = 'https://lawyers.findlaw.com';

/**
 * The response fields this client reads. got-scraping's call signature is an
 * intersection of overloads that erases to `unknown` when called from inside a
 * generic wrapper, so the response is pinned to this shape at each call site.
 */
interface PageResponse {
    statusCode?: number;
    body?: unknown;
}

/**
 * A page through a residential exit either answers quickly or is dead. Measured
 * on live exits: successful reads land in 3–10s, while a hung exit sits on the
 * socket until the request timeout — so the timeout is what decides whether a
 * slow page costs seconds or minutes of a worker's time.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_WARM_TIMEOUT_MS = 10_000;
/** Ceiling for one read end-to-end (session + request + retries). */
const DEFAULT_READ_BUDGET_MS = 25_000;
/** Cheap backoff between attempts: the next attempt uses a different exit anyway. */
const RETRY_BACKOFF_MS = 300;

export class FindLawClient {
    private readonly baseUrl: string;
    private readonly getProxyUrl?: () => string | undefined | Promise<string | undefined>;
    private readonly getProxyUrlForSession?: (
        sessionId: string,
    ) => string | undefined | Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly poolSize: number;
    private readonly delayMs: number;
    private readonly requestTimeoutMs: number;
    private readonly warmTimeoutMs: number;
    private readonly readBudgetMs: number;
    private readonly maxInFlight: number;
    private readonly log?: (message: string) => void;
    private pool: PoolEntry[] = [];
    private nextPool = 0;
    private inFlight = 0;
    private readonly waiters: Array<() => void> = [];
    private _totalRequests = 0;

    constructor(options: FindLawClientOptions = {}) {
        this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
        this.getProxyUrl = options.getProxyUrl;
        this.getProxyUrlForSession = options.getProxyUrlForSession;
        this.maxRetries = options.maxRetries ?? 4;
        this.poolSize = Math.max(1, options.poolSize ?? 4);
        this.delayMs = options.delayBetweenRequestsMs ?? 1500;
        this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
        this.warmTimeoutMs = options.warmTimeoutMs ?? DEFAULT_WARM_TIMEOUT_MS;
        this.readBudgetMs = options.readBudgetMs ?? DEFAULT_READ_BUDGET_MS;
        this.maxInFlight = Math.max(1, options.maxInFlight ?? this.poolSize * 2);
        this.log = options.log;
    }

    private ensurePool(): void {
        while (this.pool.length < this.poolSize) {
            this.pool.push({
                jar: new CookieJar(),
                sessionId: nextSessionId('worker'),
                warming: null,
                warmed: false,
                lastRequestTime: 0,
            });
        }
    }

    private pickEntry(): PoolEntry {
        this.ensurePool();
        const entry = this.pool[this.nextPool % this.pool.length];
        this.nextPool += 1;
        return entry;
    }

    /**
     * The exit this worker is currently holding. Every worker keeps its own exit
     * and reuses it: minting a new residential exit for every single request was
     * measured at ~5s of handshake per page, which is what made a run crawl.
     */
    private async entryExit(entry: PoolEntry): Promise<string | undefined> {
        if (this.getProxyUrlForSession) {
            return (await this.getProxyUrlForSession(entry.sessionId)) ?? undefined;
        }
        return (await this.getProxyUrl?.()) ?? undefined;
    }

    /**
     * Retire a worker's exit after a refusal: the worker's next request gets a
     * different exit with a clean cookie jar, so a burned exit is never reused —
     * without paying for a fresh exit on every request.
     */
    private rotate(entry: PoolEntry): void {
        entry.sessionId = nextSessionId('worker');
        entry.jar = new CookieJar();
        entry.warmed = false;
    }

    /**
     * Run one request under the in-flight cap. Requests are never nested inside
     * this helper, so a permit is always released by the call that took it.
     */
    private async request<T>(fn: () => Promise<T>): Promise<T> {
        while (this.inFlight >= this.maxInFlight) {
            await new Promise<void>((resolve) => this.waiters.push(resolve));
        }
        this.inFlight += 1;
        try {
            return await fn();
        } finally {
            this.inFlight -= 1;
            this.waiters.shift()?.();
        }
    }

    /**
     * Establish a session once per pool entry. Re-establishing on every read
     * would double the work for no benefit, so the result is remembered until an
     * attempt is refused (when the exit may be burned and cookies must be reset).
     */
    private async warm(entry: PoolEntry): Promise<void> {
        if (entry.warmed) return;
        if (entry.warming) return entry.warming;
        entry.warming = (async () => {
            const proxyUrl = await this.entryExit(entry);
            try {
                await this.request(() =>
                    gotScraping({
                        url: `${this.baseUrl}/`,
                        proxyUrl,
                        headers: HEADERS,
                        timeout: { request: this.warmTimeoutMs },
                        retry: { limit: 0 },
                        throwHttpErrors: false,
                        cookieJar: entry.jar,
                        useHeaderGenerator: false,
                    }),
                );
            } catch {
                // ignore warm-up failures
            } finally {
                entry.warmed = true;
                entry.warming = null;
            }
        })();
        return entry.warming;
    }

    private looksLikeBlock(body: string): boolean {
        if (!body || body.length < 200) return true;
        if (
            body.includes('Access Denied') ||
            body.includes('robot check') ||
            body.includes('Checking your browser') ||
            body.includes('Just a moment') ||
            body.includes('cf-chl') ||
            /challenge-platform/i.test(body) ||
            /enable-javascript/i.test(body) ||
            /ray ID/i.test(body)
        ) {
            return true;
        }
        return false;
    }

    /** Enforce minimum delay between requests on the same pool entry. */
    private async throttle(entry: PoolEntry): Promise<void> {
        const now = Date.now();
        const elapsed = now - entry.lastRequestTime;
        if (elapsed < this.delayMs) {
            await sleep(this.delayMs - elapsed + Math.floor(Math.random() * 300));
        }
        entry.lastRequestTime = Date.now();
    }

    /** Fetch a page as HTML, handling cookies, exit rotation, and retries. */
    async fetchHtml(
        url: string,
        opts?: { expect?: string; referer?: string },
    ): Promise<string> {
        const fullUrl = url.startsWith('http')
            ? url
            : `${this.baseUrl}${url.startsWith('/') ? url : `/${url}`}`;
        let lastKind: CollectionFailureKind = 'network';
        // One read is never allowed to run past this budget, whatever happens to
        // the exits: a worker's time is worth more than one unreadable page.
        const deadline = Date.now() + this.readBudgetMs;

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            if (attempt > 1 && Date.now() >= deadline) break;
            const entry = this.pickEntry();
            await this.warm(entry);
            await this.throttle(entry);
            const proxyUrl = await this.entryExit(entry);

            const headers = { ...HEADERS };
            if (opts?.referer) {
                headers.Referer = opts.referer;
            }

            try {
                const response = await this.request(
                    () =>
                        gotScraping({
                            url: fullUrl,
                            proxyUrl,
                            headers,
                            timeout: { request: this.requestTimeoutMs },
                            retry: { limit: 0 },
                            throwHttpErrors: false,
                            cookieJar: entry.jar,
                            useHeaderGenerator: false,
                        }) as Promise<PageResponse>,
                );

                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 503 || status === 502) {
                    lastKind = 'status';
                    this.log?.(`Data source busy (status ${status}) — retrying shortly…`);
                    this.rotate(entry);
                    await sleep(1000 * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                if (status === 404) {
                    this.log?.('Page not found — skipping.');
                    return '';
                }

                const blocked =
                    status >= 400 ||
                    this.looksLikeBlock(body) ||
                    (opts?.expect ? !body.includes(opts.expect) : false);

                if (blocked) {
                    lastKind = 'blocked';
                    this.log?.(`Temporary issue (status ${status}) — retrying…`);
                    this.rotate(entry);
                    await sleep(RETRY_BACKOFF_MS * attempt + Math.floor(Math.random() * 300));
                    continue;
                }

                this._totalRequests += 1;
                return body;
            } catch {
                lastKind = 'network';
                this.log?.(`Request failed (attempt ${attempt}/${this.maxRetries}) — retrying…`);
                this.rotate(entry);
                await sleep(RETRY_BACKOFF_MS * attempt + Math.floor(Math.random() * 300));
            }
        }

        // Single choke point: fixed sentence, no URL, no host, no library text.
        throw new FindLawClientError(failureMessage(lastKind), lastKind, undefined);
    }

    /** Fetch and parse HTML into a Cheerio instance. */
    async fetchCheerio(
        url: string,
        opts?: { expect?: string; referer?: string },
    ): Promise<cheerio.CheerioAPI> {
        const html = await this.fetchHtml(url, opts);
        if (!html) return cheerio.load('');
        return cheerio.load(html);
    }

    /**
     * Open a visit to one practice website. Every page of that visit reuses a
     * single sticky exit, so a multi-page visit pays for one handshake instead
     * of one per page.
     */
    openSiteVisit(): (url: string) => Promise<string | null> {
        const sessionId = `visit${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        return (url: string) => this.fetchWebsiteHtml(url, sessionId);
    }

    private async resolveSiteExit(sessionId?: string): Promise<string | undefined> {
        if (sessionId && this.getProxyUrlForSession) {
            return (await this.getProxyUrlForSession(sessionId)) ?? undefined;
        }
        return (await this.getProxyUrl?.()) ?? undefined;
    }

    /**
     * Read a page of a practice's own website (for contact discovery).
     * Returns null on any failure — never throws.
     */
    async fetchWebsiteHtml(url: string, sessionId?: string): Promise<string | null> {
        let target = url.trim();
        if (!target.startsWith('http')) target = `https://${target}`;
        if (target.includes('findlaw.com') || target.includes('lawyers.com')) return null;

        try {
            const proxyUrl = await this.resolveSiteExit(sessionId);
            const response = await this.request(
                () =>
                    gotScraping({
                        url: target,
                        proxyUrl,
                        headers: {
                            'User-Agent':
                                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                            'Accept-Language': 'en-US,en;q=0.9',
                        },
                        // A short cap keeps one slow practice site from holding up a
                        // batch — a page that has not answered by now rarely adds data.
                        timeout: { request: 8_000 },
                        retry: { limit: 0 },
                        throwHttpErrors: false,
                        useHeaderGenerator: false,
                    }) as Promise<PageResponse>,
            );

            if ((response.statusCode ?? 0) >= 400) return null;
            const body = String(response.body ?? '');
            this._totalRequests += 1;
            return body.length > 500_000 ? body.slice(0, 500_000) : body;
        } catch {
            return null;
        }
    }

    get totalRequests(): number {
        return this._totalRequests;
    }
}

/** Fixed user-facing sentence per failure kind — never carries raw details. */
export function failureMessage(kind: CollectionFailureKind): string {
    switch (kind) {
        case 'status':
            return 'The data source returned a temporary error. Please retry later.';
        case 'timeout':
            return 'The data source took too long to respond. Please retry later.';
        case 'blocked':
            return 'Access was temporarily restricted. Please retry later.';
        default:
            return 'A network problem prevented the request. Please retry later.';
    }
}
