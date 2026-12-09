/**
 * Browserless Hybrid Yelp client.
 *
 * Anti-bot strategy (verified live 2026-07-19):
 *   - Yelp is behind DataDome. The cookie is gated by entry domain + proxy IP.
 *   - Entering via a gateway country domain (yelp.fr, yelp.it, …) with a
 *     matching-country residential IP is the easy wall to clear.
 *   - A *minimal* headless browser solves the DataDome challenge once and
 *     harvests the cookie jar. After that, ALL data fetching is plain HTTP
 *     (got-scraping) with those cookies — no per-page browser navigation.
 *
 * So this client = tiny browser bootstrap + got-scraping data layer.
 */

import { gotScraping, type OptionsInit } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import {
    isGatewayCountryCode,
    resolveGatewayLocale,
    nextGatewayCountry,
    getInitialGatewayCountry,
    type GatewayCountryCode,
} from '../config/gatewayLocales.js';
import { resolveAccessLocale, rewriteUrlForAccessLocale } from '../config/locales.js';
import {
    YELP_USER_AGENT,
    yelpHeaders,
    yelpGraphqlHeaders,
    isYelpBlock,
    isBotChallenge,
    pageHasYelpContent,
    isNotFound,
} from './html.js';
import {
    readProxyEnv,
    buildProxyUrl,
    playwrightProxy,
    type ProxyEnvConfig,
} from './proxy.js';

export class YelpFetchError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly isBlocked = false,
    ) {
        super(message);
        this.name = 'YelpFetchError';
    }
}

export interface FetchHtmlMeta {
    statusCode?: number;
    htmlLength?: number;
    blocked?: boolean;
}

export interface FetchHtmlOptions {
    locale?: string;
    referer?: string;
    timeoutMs?: number;
    maxRetries?: number;
    sessionKey?: string;
    meta?: FetchHtmlMeta;
    /** Browser-only options accepted for compatibility but ignored. */
    warmSession?: boolean;
    naturalNavigation?: boolean;
    profile?: string;
    waitSelector?: string;
    beforeCapture?: unknown;
    reusePlaywrightContext?: boolean;
}

interface GatewaySession {
    country: GatewayCountryCode;
    jar: CookieJar;
    proxyUrl: string;
    warmed: boolean;
}

/**
 * Returns a full proxy URL (with inline auth) for a given gateway country + session.
 * Lets the caller supply the platform proxy (e.g. Apify Proxy) with country targeting.
 */
export type ProxyUrlFactory = (country: GatewayCountryCode, sessionId: string) => string | Promise<string>;

export interface YelpClientOptions {
    locale?: string;
    accessLocale?: string;
    proxyConfig?: ProxyEnvConfig | null;
    proxyUrl?: string;
    /** Platform proxy provider (preferred on Apify). Overrides proxyConfig/proxyUrl. */
    proxyUrlFactory?: ProxyUrlFactory;
    log?: (message: string) => void;
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

/** Split a proxy URL with inline auth into a Playwright proxy descriptor. */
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

export class YelpClient {
    readonly locale: string;
    private accessLocale: string;
    private proxyConfig: ProxyEnvConfig | null;
    private fixedProxyUrl?: string;
    private proxyUrlFactory?: ProxyUrlFactory;
    private log?: (message: string) => void;
    private session: GatewaySession | null = null;
    private bootstrapping = false;

    constructor(options: YelpClientOptions = {}) {
        this.locale = options.locale ?? 'US';
        this.accessLocale = options.accessLocale ?? getInitialGatewayCountry();
        this.proxyConfig = options.proxyConfig ?? readProxyEnv();
        this.fixedProxyUrl = options.proxyUrl;
        this.proxyUrlFactory = options.proxyUrlFactory;
        this.log = options.log;
    }

    getAccessLocale(): string {
        return this.accessLocale;
    }

    getProxyConfig(): ProxyEnvConfig | null {
        return this.proxyConfig;
    }

    private gatewayCountry(): GatewayCountryCode {
        return isGatewayCountryCode(this.accessLocale)
            ? (this.accessLocale as GatewayCountryCode)
            : getInitialGatewayCountry();
    }

    /** DataImpulse sessid accepts only simple tokens — strip spaces/punctuation. */
    private static sanitizeSessionId(sessionId: string): string {
        const clean = sessionId.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
        return clean || `s_${Date.now().toString(36)}`;
    }

    private async proxyForSession(sessionId: string): Promise<string> {
        const safe = YelpClient.sanitizeSessionId(sessionId);
        if (this.proxyUrlFactory) return this.proxyUrlFactory(this.gatewayCountry(), safe);
        if (this.fixedProxyUrl) return this.fixedProxyUrl;
        if (this.proxyConfig) {
            return buildProxyUrl(this.proxyConfig, this.gatewayCountry().toLowerCase(), safe);
        }
        throw new Error('No proxy configured. Enable proxy in the actor input.');
    }

    /** Launch a minimal browser, solve DataDome on the gateway domain, harvest cookies. */
    private async bootstrap(sessionId: string): Promise<void> {
        while (this.bootstrapping) {
            await sleep(250);
        }
        if (this.session?.warmed) return;
        this.bootstrapping = true;

        const country = this.gatewayCountry();
        const localeCfg = resolveGatewayLocale(country);
        const safeSessionId = YelpClient.sanitizeSessionId(sessionId);
        const proxyUrl = await this.proxyForSession(sessionId);
        const domain = localeCfg.domain.replace(/^www\./, '');

        this.log?.('Initializing session…');

        const browser: Browser = await chromium.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
        });

        try {
            const proxy =
                this.proxyUrlFactory || this.fixedProxyUrl
                    ? toPlaywrightProxy(proxyUrl)
                    : playwrightProxy(this.proxyConfig!, country, safeSessionId);
            const ctx: BrowserContext = await browser.newContext({
                proxy,
                userAgent: YELP_USER_AGENT,
                extraHTTPHeaders: { 'Accept-Language': localeCfg.language },
            });
            const page = await ctx.newPage();

            await page.goto(`${localeCfg.baseUrl}/`, { waitUntil: 'commit', timeout: 40_000 }).catch(() => {});
            await sleep(3000);

            const deadline = Date.now() + 60_000;
            let cookies: Record<string, string> = {};
            while (Date.now() < deadline) {
                const all = await ctx.cookies();
                cookies = Object.fromEntries(all.map((c) => [c.name, c.value]));
                if (cookies['datadome']) break;
                await sleep(1500);
                if (Date.now() > deadline - 30_000) {
                    await page
                        .goto(`${localeCfg.baseUrl}/biz/mamas-fish-house-lahaina`, { waitUntil: 'commit', timeout: 30_000 })
                        .catch(() => {});
                    await sleep(3000);
                }
            }

            const jar = new CookieJar();
            for (const [name, value] of Object.entries(cookies)) {
                if (!name || value == null) continue;
                try {
                    jar.setCookieSync(`${name}=${value}; Domain=.${domain}; Path=/`, `https://${domain}/`);
                } catch {
                    /* skip bad cookie */
                }
            }

            this.session = { country, jar, proxyUrl, warmed: true };
            const ok = Object.keys(cookies).length > 0;
            this.log?.(ok ? 'Session ready.' : 'Session initialized (retrying).');
        } finally {
            await browser.close().catch(() => {});
            this.bootstrapping = false;
        }
    }

    async rotateGatewayCountry(): Promise<boolean> {
        const next = nextGatewayCountry(this.gatewayCountry());
        if (!next) return false;
        this.log?.('Adjusting connection route…');
        this.accessLocale = next;
        this.session = null;
        return true;
    }

    async resetAllSessions(): Promise<void> {
        this.session = null;
        this.log?.('Session state cleared');
    }

    async fetchHtml(url: string, options: FetchHtmlOptions = {}): Promise<string> {
        const {
            referer,
            timeoutMs = 60_000,
            maxRetries = 4,
            sessionKey,
            meta,
        } = options;
        // Headers/referer always follow the active gateway domain, not the data locale.
        const locale = this.accessLocale;

        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            if (!this.session?.warmed) {
                await this.bootstrap(sessionKey ?? `html_${attempt}`);
            }
            const session = this.session!;
            // Fetch on the active gateway domain (yelp.fr, …), rewriting yelp.com URLs.
            const fetchUrl = rewriteUrlForAccessLocale(url, this.accessLocale);

            try {
                const proxyUrl = session.proxyUrl;
                const gotOptions: OptionsInit = {
                    url: fetchUrl,
                    cookieJar: session.jar,
                    proxyUrl,
                    headers: {
                        ...yelpHeaders(locale),
                        Referer: referer ?? `${resolveAccessLocale(locale).baseUrl}/`,
                        'User-Agent': YELP_USER_AGENT,
                    },
                    throwHttpErrors: false,
                    timeout: { request: timeoutMs },
                    retry: { limit: 0 },
                    responseType: 'text',
                    followRedirect: true,
                };

                const response = await gotScraping(gotOptions);
                const status = response.statusCode;
                const html = typeof response.body === 'string' ? response.body : '';

                if (meta) {
                    meta.statusCode = status;
                    meta.htmlLength = html.length;
                    meta.blocked = false;
                }

                if (status === 200 && (pageHasYelpContent(html) || html.includes('application/ld+json'))) {
                    return html;
                }

                if (status === 404 || isNotFound(html, '')) {
                    throw new YelpFetchError('Page not found', url, 404);
                }

                const blocked = isYelpBlock(html, status) || isBotChallenge(html) || status === 403 || status === 503;
                if (meta) meta.blocked = blocked;

                if (blocked) {
                    this.log?.('Temporary rate limit — retrying with a new route…');
                    this.session = null;
                    if (await this.rotateGatewayCountry()) {
                        continue;
                    }
                    throw new YelpFetchError(`Yelp temporarily unavailable (HTTP ${status})`, url, status, true);
                }

                // Non-block empty/odd response — return what we have.
                if (html) return html;
                throw new YelpFetchError('Empty response', url, status);
            } catch (error) {
                lastError = error instanceof Error ? error : new Error(String(error));
                const retryable =
                    lastError instanceof YelpFetchError
                        ? lastError.isBlocked || !lastError.statusCode
                        : true;
                if (retryable && attempt < maxRetries) {
                    this.session = null;
                    await sleep(1500 * attempt);
                    continue;
                }
                throw lastError;
            }
        }

        throw lastError ?? new YelpFetchError('Failed to fetch page', url);
    }

    async fetchGraphQLBatch<T = unknown>(
        payload: unknown[],
        options: { operationName: string; referer?: string; locale?: string; sessionKey?: string },
    ): Promise<T> {
        if (!this.session?.warmed) {
            await this.bootstrap(options.sessionKey ?? 'gql');
        }
        const session = this.session!;
        const locale = options.locale ?? this.accessLocale;
        const referer = options.referer ?? `${resolveAccessLocale(locale).baseUrl}/`;

        const base = resolveAccessLocale(locale).baseUrl;
        const response = await gotScraping({
            url: `${base}/gql/batch`,
            method: 'POST',
            cookieJar: session.jar,
            proxyUrl: session.proxyUrl,
            headers: {
                ...yelpGraphqlHeaders(referer, options.operationName, locale),
                Origin: base,
                'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
                'sec-ch-ua-mobile': '?0',
                'sec-ch-ua-platform': '"Windows"',
            },
            body: JSON.stringify(payload),
            throwHttpErrors: false,
            timeout: { request: 30_000 },
            retry: { limit: 0 },
            responseType: 'text',
        });

        const status = response.statusCode;
        const text = typeof response.body === 'string' ? response.body : '';

        if (status >= 400 || !text.trim()) {
            throw new YelpFetchError(`Data feed unavailable (HTTP ${status})`, 'reviews', status, status === 403);
        }

        try {
            return JSON.parse(text) as T;
        } catch {
            if (isYelpBlock(text, status) || isBotChallenge(text)) {
                throw new YelpFetchError('Data feed temporarily unavailable', 'reviews', status, true);
            }
            throw new YelpFetchError('Unexpected data feed response', 'reviews', status);
        }
    }

    /** Current session proxy URL (for website email enrichment dereference). */
    getProxyUrl(): string | undefined {
        return this.session?.proxyUrl ?? this.fixedProxyUrl;
    }

    /** Global visitor id from the `wdi` cookie — required by the review GraphQL op. */
    getGuv(): string {
        const jar = this.session?.jar;
        if (!jar) return '';
        try {
            const cookies = jar.getCookiesSync(`${resolveAccessLocale(this.accessLocale).baseUrl}/`);
            const wdi = cookies.find((c) => c.key === 'wdi')?.value ?? '';
            // wdi format: "2|<GUID>|<...>"
            const parts = wdi.split('|');
            return parts[1] ?? '';
        } catch {
            return '';
        }
    }

    /** Extract Yelp's opaque encBizId from a business page's HTML. */
    static extractEncBizId(html: string): string | null {
        const m =
            html.match(/name="yelp-biz-id"\s+content="([A-Za-z0-9_-]{16,})"/) ||
            html.match(/"businessId":"([A-Za-z0-9_-]{16,})"/) ||
            html.match(/encid&quot;:&quot;([A-Za-z0-9_-]{16,})&quot;/) ||
            html.match(/"encid":"([A-Za-z0-9_-]{16,})"/);
        return m?.[1] ?? null;
    }
}
