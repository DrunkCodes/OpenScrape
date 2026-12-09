/**
 * Resilient OpenTable client.
 *
 * Access strategy (proven in production): obtain a warm session once, then
 * fetch all data over fast HTTP. Country/route rotation happens automatically
 * on any soft block — end users never choose a region, and no route details are
 * ever logged, surfaced in the output, or documented.
 *
 * Speed design (learned from the Google Maps actor):
 *   - Warm sessions are cached per route, never thrown away on rotation.
 *   - A long-lived background browser refreshes cookies on a timer, so the
 *     HTTP path never blocks on a cold challenge after the first warm-up.
 *   - Rotation is single-flight and pre-warms the next route in the
 *     background while the blocked request waits.
 *   - External contact fetches never trigger a browser warm-up.
 *
 * Supports both proxy sources:
 *   - `proxyUrlFactory` → managed platform proxy (preferred on Apify), country-targeted.
 *   - `proxyConfig`     → local development proxy (DataImpulse etc.).
 */

import { gotScraping, type OptionsInit } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import * as cheerio from 'cheerio';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import {
    getInitialGatewayCountry,
    nextGatewayCountry,
    resolveGatewayLocale,
    type GatewayCountryCode,
} from '../config/gatewayLocales.js';
import { MAX_FETCH_ATTEMPTS, REQUEST_TIMEOUT_MS, USER_AGENT, WINDOW_VARS_MARKER } from '../config/constants.js';
import { LogMessages } from '../utils/actorLog.js';
import {
    buildProxyUrl,
    sanitizeSessionId,
    type ProxyEnvConfig,
} from '../utils/proxy.js';

/** How long a warm session is trusted before it is refreshed. */
const MAX_SESSION_AGE_MS = 25 * 60_000;
/** How often the background browser harvests fresh cookies. */
const COOKIE_POLL_INTERVAL_MS = 4 * 60_000;
/** Stop the background refresher after this many consecutive failed ticks. */
const MAX_POLL_FAILURES = 3;
/** Safety cap on the background refresher's lifetime. */
const MAX_POLL_LIFETIME_MS = 6 * 60 * 60_000;

export class OpenTableFetchError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly isBlocked = false,
    ) {
        super(message);
        this.name = 'OpenTableFetchError';
    }
}

/** Returns a full proxy URL (with inline auth) for a gateway country + session. */
export type ProxyUrlFactory = (country: GatewayCountryCode, sessionId: string) => string | Promise<string>;

export interface OpenTableClientOptions {
    proxyConfig?: ProxyEnvConfig | null;
    proxyUrlFactory?: ProxyUrlFactory;
    log?: (message: string) => void;
}

interface GatewaySession {
    country: GatewayCountryCode;
    jar: CookieJar;
    proxyUrl?: string;
    baseUrl: string;
    domain: string;
    language: string;
    warmedAt: number;
}

interface CookiePoller {
    browser: Browser;
    context: BrowserContext | null;
    page: Page | null;
    country: GatewayCountryCode | null;
    timer: NodeJS.Timeout | null;
    failures: number;
    startedAt: number;
    busy: boolean;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Split a proxy URL with inline auth into a Playwright proxy descriptor. */
function toPlaywrightProxy(proxyUrl: string): { server: string; username?: string; password?: string } {
    try {
        const parsed = new URL(proxyUrl);
        const descriptor: { server: string; username?: string; password?: string } = {
            server: `${parsed.protocol}//${parsed.host}`,
        };
        if (parsed.username) descriptor.username = decodeURIComponent(parsed.username);
        if (parsed.password) descriptor.password = decodeURIComponent(parsed.password);
        return descriptor;
    } catch {
        return { server: proxyUrl };
    }
}

function buildUrl(
    path: string,
    searchParams?: Record<string, string | number | boolean | undefined | null>,
): string {
    const absolute = /^https?:\/\//i.test(path) ? path : `https://www.opentable.com${path}`;
    const url = new URL(absolute);
    for (const [key, value] of Object.entries(searchParams ?? {})) {
        if (value === undefined || value === null || value === '') continue;
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}

export class OpenTableClient {
    private accessLocale: GatewayCountryCode;
    private readonly proxyConfig: ProxyEnvConfig | null;
    private readonly proxyUrlFactory?: ProxyUrlFactory;
    private readonly log?: (message: string) => void;

    /** Warm sessions per route — rotation keeps them for later reuse. */
    private readonly sessionCache = new Map<GatewayCountryCode, GatewaySession>();
    /** In-flight warm-ups per route (single-flight warm). */
    private readonly warmInFlight = new Map<GatewayCountryCode, Promise<GatewaySession>>();

    /** Currently active session (cache hit or last warmed). */
    private session: GatewaySession | null = null;
    /** Last known proxy URL — lets external fetches skip any warm-up. */
    private lastProxyUrl: string | undefined;

    private poller: CookiePoller | null = null;
    /** One Chromium process shared by all fetch lanes (contexts stay per-lane). */
    private sharedBrowser: Browser | null = null;
    private sharedBrowserInFlight: Promise<Browser> | null = null;

    /** Count of upstream page requests attempted (for the run summary). */
    upstreamRequestCount = 0;

    constructor(options: OpenTableClientOptions = {}) {
        this.accessLocale = getInitialGatewayCountry();
        this.proxyConfig = options.proxyConfig ?? null;
        this.proxyUrlFactory = options.proxyUrlFactory;
        this.log = options.log;
    }

    getAccessLocale(): GatewayCountryCode {
        return this.accessLocale;
    }

    getBaseUrl(): string {
        return this.session?.baseUrl ?? resolveGatewayLocale(this.accessLocale).baseUrl;
    }

    /** Rewrite any OpenTable TLD onto a route's own base URL (lane-safe). */
    toAbsoluteUrl(path: string, country?: GatewayCountryCode): string {
        const base = country ? resolveGatewayLocale(country).baseUrl : this.getBaseUrl();
        if (/^https?:\/\//i.test(path)) {
            try {
                const url = new URL(path);
                if (/opentable\./i.test(url.hostname)) {
                    url.protocol = 'https:';
                    url.hostname = new URL(base).hostname;
                    return url.toString();
                }
            } catch {
                /* fall through */
            }
            return path;
        }
        return `${base}${path.startsWith('/') ? path : `/${path}`}`;
    }

    /** Warm an isolated session for a parallel fetch lane. */
    async warmSessionForLane(country: GatewayCountryCode, sessionId: string): Promise<GatewaySession> {
        const proxyUrl = await this.proxyForSession(country, sessionId).catch(() => undefined);
        const browser = await this.getSharedBrowser();
        return this.warmSession(country, proxyUrl, browser);
    }

    /** Lazily launch the single browser process shared by all lanes. */
    private async getSharedBrowser(): Promise<Browser> {
        if (this.sharedBrowser) return this.sharedBrowser;
        if (!this.sharedBrowserInFlight) {
            this.sharedBrowserInFlight = chromium
                .launch({
                    headless: true,
                    args: [
                        '--no-sandbox',
                        '--disable-dev-shm-usage',
                        '--disable-blink-features=AutomationControlled',
                    ],
                })
                .then((browser) => {
                    this.sharedBrowser = browser;
                    return browser;
                })
                .finally(() => {
                    this.sharedBrowserInFlight = null;
                });
        }
        return this.sharedBrowserInFlight;
    }

    /** Current session proxy URL (used for external contact enrichment). */
    getProxyUrl(): string | undefined {
        return this.session?.proxyUrl ?? this.lastProxyUrl;
    }

    private async proxyForSession(country: GatewayCountryCode, sessionId: string): Promise<string | undefined> {
        const safe = sanitizeSessionId(sessionId);
        if (this.proxyUrlFactory) return this.proxyUrlFactory(country, safe);
        if (this.proxyConfig) {
            const locale = resolveGatewayLocale(country);
            return buildProxyUrl(this.proxyConfig, locale.proxyCountry, safe);
        }
        return undefined;
    }

    looksLikeBlock(body: string, status: number): boolean {
        if (status === 403 || status === 429 || status === 503) return true;
        if (!body || body.length < 800) return true;
        if (
            body.includes('sec-if-cpt-container') ||
            body.includes('Access Denied') ||
            body.includes('Checking your browser') ||
            body.includes('Just a moment') ||
            /access denied/i.test(body)
        ) {
            return true;
        }
        return false;
    }

    hasUsefulContent(body: string): boolean {
        return (
            body.includes(WINDOW_VARS_MARKER) ||
            body.includes('__INITIAL_STATE__') ||
            body.includes('restaurantId')
        );
    }

    /**
     * Minimal browser bootstrap for one route: solve the initial challenge once
     * and harvest the cookie jar. `waitUntil: 'commit'` avoids waiting for full
     * page load; the browser is closed immediately afterwards.
     */
    private async warmSession(
        country: GatewayCountryCode,
        proxyUrlOverride?: string,
        browserOverride?: Browser,
    ): Promise<GatewaySession> {
        const locale = resolveGatewayLocale(country);

        const proxyUrl =
            proxyUrlOverride ?? (await this.proxyForSession(country, `warm_${country}`).catch(() => undefined));

        this.log?.(LogMessages.init);

        let browser: Browser | null = null;
        const makeSession = (jar: CookieJar): GatewaySession => ({
            country,
            jar,
            proxyUrl,
            baseUrl: locale.baseUrl,
            domain: locale.domain,
            language: locale.language,
            warmedAt: Date.now(),
        });

        try {
            // Lanes reuse the shared browser process; a bare warm-up launches
            // its own and closes it when done.
            browser = browserOverride ?? (await chromium.launch({
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-blink-features=AutomationControlled',
                ],
            }));

            const contextOptions: Parameters<Browser['newContext']>[0] = {
                userAgent: USER_AGENT,
                locale: locale.language.split(',')[0] || 'en-US',
                extraHTTPHeaders: { 'Accept-Language': locale.language },
            };
            if (proxyUrl) contextOptions.proxy = toPlaywrightProxy(proxyUrl);

            const ctx: BrowserContext = await browser.newContext(contextOptions);
            const page = await ctx.newPage();

            await page
                .goto(`${locale.baseUrl}/`, { waitUntil: 'commit', timeout: 40_000 })
                .catch(() => {});
            await sleep(2000);

            let cookies = await ctx.cookies();
            if (cookies.length < 2) {
                await page
                    .goto(`${locale.baseUrl}/s?term=dinner&covers=2`, {
                        waitUntil: 'commit',
                        timeout: 35_000,
                    })
                    .catch(() => {});
                await sleep(2000);
                cookies = await ctx.cookies();
            }

            const jar = this.jarFromCookies(cookies, locale.domain, locale.baseUrl);
            // The context's work is done once the jar is harvested — close it
            // so the shared browser does not accumulate idle contexts.
            try {
                await ctx.close();
            } catch {
                /* ignore */
            }
            this.log?.(LogMessages.sessionReady);
            return makeSession(jar);
        } catch {
            this.log?.(LogMessages.retry);
            // Soft-fail: still attempt the HTTP path with an empty jar.
            return makeSession(new CookieJar());
        } finally {
            if (!browserOverride) {
                try {
                    await browser?.close();
                } catch {
                    /* ignore */
                }
            }
        }
    }

    private jarFromCookies(
        cookies: Array<{ name?: string; value?: string }>,
        domain: string,
        baseUrl: string,
    ): CookieJar {
        const jar = new CookieJar();
        const cookieDomain = `.${domain.replace(/^www\./, '')}`;
        for (const cookie of cookies) {
            if (!cookie.name || cookie.value == null) continue;
            try {
                jar.setCookieSync(
                    `${cookie.name}=${cookie.value}; Domain=${cookieDomain}; Path=/`,
                    `${baseUrl}/`,
                );
            } catch {
                /* skip malformed cookie */
            }
        }
        return jar;
    }

    /** Warm session for the active route: cache hit, in-flight, or fresh warm. */
    private async ensureWarmSession(): Promise<GatewaySession> {
        const cached = this.sessionCache.get(this.accessLocale);
        if (cached) {
            this.session = cached;
            this.lastProxyUrl = cached.proxyUrl ?? this.lastProxyUrl;
            return cached;
        }

        let inflight = this.warmInFlight.get(this.accessLocale);
        if (!inflight) {
            const country = this.accessLocale;
            inflight = this.warmSession(country);
            this.warmInFlight.set(country, inflight);
            // Kick off the background cookie refresher on the first warm-up.
            this.startCookiePoller();
        }
        try {
            const session = await inflight;
            this.sessionCache.set(this.accessLocale, session);
            this.session = session;
            this.lastProxyUrl = session.proxyUrl ?? this.lastProxyUrl;
            return session;
        } finally {
            this.warmInFlight.delete(this.accessLocale);
        }
    }

    /** Drop stale sessions (past their trusted age) from the cache. */
    private evictStaleSessions(): void {
        const now = Date.now();
        for (const [country, session] of this.sessionCache) {
            if (now - session.warmedAt > MAX_SESSION_AGE_MS) this.sessionCache.delete(country);
        }
    }

    /**
     * Background cookie refresher. Keeps one long-lived browser alive and
     * periodically re-solves the lightweight check, so the HTTP path's cookie
     * jar never goes stale mid-run and never blocks on a cold start again.
     */
    private startCookiePoller(): void {
        if (this.poller) return;

        const poller: CookiePoller = {
            browser: null as unknown as Browser,
            context: null,
            page: null,
            country: null,
            timer: null,
            failures: 0,
            startedAt: Date.now(),
            busy: false,
        };
        this.poller = poller;

        const tick = async (): Promise<void> => {
            if (!this.poller || poller.busy) return;
            if (Date.now() - poller.startedAt > MAX_POLL_LIFETIME_MS) {
                this.stopCookiePoller();
                return;
            }
            poller.busy = true;
            try {
                const country = this.accessLocale;
                const locale = resolveGatewayLocale(country);

                // (Re)open the browser lazily on the first tick.
                if (!poller.browser) {
                    poller.browser = await chromium.launch({
                        headless: true,
                        args: [
                            '--no-sandbox',
                            '--disable-dev-shm-usage',
                            '--disable-blink-features=AutomationControlled',
                        ],
                    });
                }

                // The active route may have rotated — switch contexts if needed.
                if (!poller.context || poller.country !== country) {
                    try {
                        await poller.context?.close();
                    } catch {
                        /* ignore */
                    }
                    const contextOptions: Parameters<Browser['newContext']>[0] = {
                        userAgent: USER_AGENT,
                        locale: locale.language.split(',')[0] || 'en-US',
                        extraHTTPHeaders: { 'Accept-Language': locale.language },
                    };
                    const proxyUrl = await this.proxyForSession(country, `poll_${country}`).catch(() => undefined);
                    if (proxyUrl) contextOptions.proxy = toPlaywrightProxy(proxyUrl);
                    poller.context = await poller.browser.newContext(contextOptions);
                    poller.page = await poller.context.newPage();
                    poller.country = country;
                }

                const page = poller.page;
                if (!page || page.isClosed()) {
                    poller.page = await poller.context.newPage();
                }
                const activePage = poller.page!;

                await activePage
                    .goto(`${locale.baseUrl}/s?term=dinner&covers=2`, {
                        waitUntil: 'commit',
                        timeout: 30_000,
                    })
                    .catch(() => {});
                await sleep(2500);

                const cookies = await poller.context.cookies();
                if (cookies.length >= 2) {
                    const jar = this.jarFromCookies(cookies, locale.domain, locale.baseUrl);
                    const cached = this.sessionCache.get(country);
                    if (cached) this.sessionCache.set(country, { ...cached, jar, warmedAt: Date.now() });
                    if (this.session?.country === country) {
                        this.session = { ...this.session, jar, warmedAt: Date.now() };
                    }
                }
                poller.failures = 0;
            } catch {
                poller.failures += 1;
                if (poller.failures >= MAX_POLL_FAILURES) this.stopCookiePoller();
            } finally {
                poller.busy = false;
            }
        };

        poller.timer = setInterval(() => {
            void tick();
        }, COOKIE_POLL_INTERVAL_MS);
        // Run the first refresh shortly after warm-up so the jar stays fresh.
        poller.timer.unref?.();
        setTimeout(() => void tick(), 45_000).unref?.();
    }

    private stopCookiePoller(): void {
        const poller = this.poller;
        this.poller = null;
        if (!poller) return;
        try {
            if (poller.timer) clearInterval(poller.timer);
        } catch {
            /* ignore */
        }
        void (async () => {
            try {
                await poller.context?.close();
            } catch {
                /* ignore */
            }
            try {
                await poller.browser?.close();
            } catch {
                /* ignore */
            }
        })();
    }

    /**
     * Rotate to the next route after a soft block. Single-flight; drops the
     * blocked route's session and pre-warms the next route in the background
     * so the retry can start as soon as it is ready. Routes wrap around so a
     * long run never runs out of options.
     */
    private async rotateAfterBlock(blockedCountry: GatewayCountryCode): Promise<void> {
        this.sessionCache.delete(blockedCountry);
        const next = nextGatewayCountry(this.accessLocale) ?? getInitialGatewayCountry();
        this.accessLocale = next;
        this.session = null;
        // Pre-warm in the background; ensureWarmSession() awaits the same promise.
        if (!this.warmInFlight.has(next) && !this.sessionCache.has(next)) {
            const inflight = this.warmSession(next);
            this.warmInFlight.set(next, inflight);
            inflight
                .then((session) => {
                    this.sessionCache.set(next, session);
                })
                .catch(() => {
                    /* retried on next fetch */
                })
                .finally(() => {
                    this.warmInFlight.delete(next);
                });
        }
    }

    /** Rewrite any OpenTable TLD onto the currently active route. */
    private toAbsolute(path: string): string {
        const base = this.getBaseUrl();
        if (/^https?:\/\//i.test(path)) {
            try {
                const url = new URL(path);
                if (/opentable\./i.test(url.hostname)) {
                    url.protocol = 'https:';
                    url.hostname = new URL(base).hostname;
                    return url.toString();
                }
            } catch {
                /* fall through */
            }
            return path;
        }
        return `${base}${path.startsWith('/') ? path : `/${path}`}`;
    }

    /** Fetch an OpenTable page, rotating the route on soft blocks. */
    async fetchHtml(
        path: string,
        searchParams?: Record<string, string | number | boolean | undefined | null>,
        opts?: { expect?: string },
    ): Promise<string> {
        let retriedSameSession = false;
        for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
            this.evictStaleSessions();
            if (!this.session || this.session.country !== this.accessLocale) {
                await this.ensureWarmSession();
            }
            const session = this.session;
            if (!session) throw new OpenTableFetchError('Temporary collection failure', this.toAbsolute(path));
            const url = buildUrl(this.toAbsolute(path), searchParams);

            try {
                this.upstreamRequestCount += 1;
                const gotOptions: OptionsInit = {
                    url,
                    cookieJar: session.jar,
                    proxyUrl: session.proxyUrl,
                    timeout: { request: REQUEST_TIMEOUT_MS },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    http2: false,
                    headers: {
                        'User-Agent': USER_AGENT,
                        'Accept-Language': session.language,
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                        Referer: `${session.baseUrl}/`,
                    },
                };

                const response = await gotScraping(gotOptions);
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 404) {
                    throw new OpenTableFetchError('Not found', url, 404, false);
                }

                const blocked =
                    this.looksLikeBlock(body, status) ||
                    (opts?.expect ? !body.includes(opts.expect) && !this.hasUsefulContent(body) : false);

                if (blocked) {
                    this.log?.(LogMessages.retry);
                    await this.rotateAfterBlock(session.country);
                    await sleep(400 * attempt);
                    continue;
                }

                return body;
            } catch (error) {
                if (error instanceof OpenTableFetchError && !error.isBlocked) throw error;
                this.log?.(LogMessages.retry);
                // A transient network error usually clears on the same warm
                // session — only rotate (and pay for a fresh warm-up) if the
                // immediate retry also fails.
                if (!(error instanceof OpenTableFetchError) && !retriedSameSession) {
                    retriedSameSession = true;
                    await sleep(300);
                    continue;
                }
                await this.rotateAfterBlock(session.country);
                await sleep(400 * attempt);
            }
        }

        throw new OpenTableFetchError('Temporary collection failure', this.toAbsolute(path));
    }

    /** Fetch a page and extract the embedded application state object. */
    async fetchWindowVars(
        path: string,
        searchParams?: Record<string, string | number | boolean | undefined | null>,
    ): Promise<Record<string, unknown>> {
        const html = await this.fetchHtml(path, searchParams, { expect: WINDOW_VARS_MARKER });
        const $ = cheerio.load(html);
        let script = $('script#primary-window-vars').text();
        if (!script) {
            const match = html.match(/id=["']primary-window-vars["'][^>]*>([\s\S]*?)<\/script>/i);
            script = match?.[1] ?? '';
        }
        if (!script) {
            throw new OpenTableFetchError('No data available', buildUrl(this.toAbsolute(path), searchParams));
        }
        const parsed = JSON.parse(script);
        return (parsed.windowVariables ?? parsed) as Record<string, unknown>;
    }

    /**
     * Fetch any external page (a restaurant's own website) using the current
     * session's proxy. Best-effort — returns null instead of throwing. Never
     * triggers a session warm-up: enrichment must not pay for a cold start.
     */
    async fetchExternal(url: string, timeoutMs = 12_000, proxyOverride?: string): Promise<string | null> {
        if (!/^https?:\/\//i.test(url)) return null;
        try {
            let proxyUrl = proxyOverride ?? this.lastProxyUrl;
            if (!proxyUrl && (this.proxyUrlFactory || this.proxyConfig)) {
                proxyUrl = await this.proxyForSession(this.accessLocale, 'ext').catch(() => undefined);
            }
            const response = await gotScraping({
                url,
                proxyUrl,
                timeout: { request: timeoutMs },
                retry: { limit: 1 },
                throwHttpErrors: false,
                http2: false,
                useHeaderGenerator: true,
                headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'] },
                headers: { 'Accept-Language': 'en-US,en;q=0.9' },
            });
            const status = response.statusCode ?? 0;
            if (status >= 400) return null;
            const html = String(response.body ?? '');
            if (html.length < 200) return null;
            return html.length > 600_000 ? html.slice(0, 600_000) : html;
        } catch {
            return null;
        }
    }

    async dispose(): Promise<void> {
        this.stopCookiePoller();
        this.sessionCache.clear();
        this.warmInFlight.clear();
        this.session = null;
        if (this.sharedBrowser) {
            const browser = this.sharedBrowser;
            this.sharedBrowser = null;
            try {
                await browser.close();
            } catch {
                /* ignore */
            }
        }
    }
}

/**
 * An isolated fetch lane: its own warm session (own cookie jar) and its own
 * proxy IP, with rotation that never touches the main client's state. Lanes
 * exist so parallel workers can collect without interfering with each other.
 * Returned in a disposable wrapper — always call `dispose()` when done.
 */
export interface FetchLane {
    fetchHtml: (path: string, opts?: { expect?: string }) => Promise<string>;
    fetchExternal: (url: string, timeoutMs?: number) => Promise<string | null>;
    dispose: () => Promise<void>;
}

export function createFetchLane(client: OpenTableClient, laneIndex: number): FetchLane {
    let country: GatewayCountryCode = client.getAccessLocale();
    let session: GatewaySession | null = null;

    const warm = async (): Promise<void> => {
        session = await client.warmSessionForLane(country, `lane${laneIndex}_${country}`);
    };

    const rotate = (): void => {
        const next = nextGatewayCountry(country) ?? getInitialGatewayCountry();
        country = next;
        session = null;
    };

    // Sessions warm lazily on first fetch — unused lanes cost nothing.
    const fetchHtml = async (path: string, opts?: { expect?: string }): Promise<string> => {
        for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
            if (!session) await warm();
            const active = session;
            if (!active) throw new OpenTableFetchError('Temporary collection failure', client.toAbsoluteUrl(path, country));
            const url = buildUrl(client.toAbsoluteUrl(path, country));

            try {
                const response = await gotScraping({
                    url,
                    cookieJar: active.jar,
                    proxyUrl: active.proxyUrl,
                    timeout: { request: REQUEST_TIMEOUT_MS },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    http2: false,
                    headers: {
                        'User-Agent': USER_AGENT,
                        'Accept-Language': active.language,
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                        Referer: `${active.baseUrl}/`,
                    },
                });
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 404) {
                    throw new OpenTableFetchError('Not found', url, 404, false);
                }

                const blocked =
                    client.looksLikeBlock(body, status) ||
                    (opts?.expect ? !body.includes(opts.expect) && !client.hasUsefulContent(body) : false);

                if (blocked) {
                    await sleep(400 * attempt);
                    rotate();
                    continue;
                }

                return body;
            } catch (error) {
                if (error instanceof OpenTableFetchError && !error.isBlocked) throw error;
                await sleep(400 * attempt);
                rotate();
            }
        }
        throw new OpenTableFetchError('Temporary collection failure', client.toAbsoluteUrl(path, country));
    };

    return {
        fetchHtml,
        fetchExternal: (url: string, timeoutMs?: number) => client.fetchExternal(url, timeoutMs, session?.proxyUrl),
        dispose: async () => {
            session = null;
        },
    };
}
