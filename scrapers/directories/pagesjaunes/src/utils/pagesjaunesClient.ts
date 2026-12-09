/**
 * PagesJaunes collection core — warm-session access with layered rotation.
 *
 * One browser warm-up establishes a trusted session; data pages are then
 * collected over fast connections with automatic rotation of exit and session
 * on any soft block. Enrichment workers each hold their own fetch lane — own
 * session, own cookies, own exit — so parallel detail lookups never collide
 * on one identity. Lane warm-ups are serialized to keep memory flat.
 *
 * Raw errors never reach the log: callers present sanitized, user-facing
 * sentences only.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { chromium, type Browser } from 'playwright';
import { parseListingItems } from './parse.js';
import { extractContactsFromHtml, contactPagePaths, type WebsiteContactResult } from './websiteContact.js';

const WEB = 'https://www.pagesjaunes.fr';

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_FETCH_ATTEMPTS = 6;
const REQUEST_TIMEOUT_MS = 30_000;
/** Resolver retries, each on a fresh session. */
const RESOLVER_ATTEMPTS = 4;
/** How many lane warm-ups may queue ahead of a fetch (safety valve). */
const LANE_WARM_TIMEOUT_MS = 120_000;
/** Warm-ups that may overlap — keeps several workers ready in parallel. */
const WARM_CONCURRENCY = 2;
/** Cookie names that mean the warmed session identity is in place. */
const SESSION_COOKIE_NAMES = ['vajpj', 'pjtmctxv1', '_pprv', '__cf_bm'];

/**
 * Read the warm-up context's cookies as soon as the session identity exists,
 * with a hard ceiling so a slow first paint never stalls a worker.
 */
async function collectWarmCookies(ctx: { cookies: () => Promise<Array<{ name: string; value: string }>> }): Promise<
    Array<{ name: string; value: string }>
> {
    const deadline = Date.now() + WARM_COOKIE_WAIT_MS;
    let cookies: Array<{ name: string; value: string }> = [];
    for (;;) {
        try {
            cookies = await ctx.cookies();
        } catch {
            cookies = [];
        }
        if (cookies.some((c) => SESSION_COOKIE_NAMES.includes(c.name))) return cookies;
        if (Date.now() >= deadline) return cookies;
        await new Promise((r) => setTimeout(r, 250));
    }
}

/** Upper bound on waiting for the session cookies to appear. */
const WARM_COOKIE_WAIT_MS = 8_000;
/** Cached lanes older than this are refreshed proactively on acquisition. */
const LANE_MAX_AGE_MS = 20 * 60_000;

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    finalUrl: string;
}

export interface PagesJaunesClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    log?: (message: string) => void;
}

/** A dedicated enrichment channel: own session, own cookies, own exit. */
export interface FetchLane {
    fetchHtml: (url: string) => Promise<FetchResult>;
    fetchWebsiteContacts: (website: string) => Promise<WebsiteContactResult>;
    /** Re-establish this lane's session on demand (used for stale caches). */
    refresh: () => Promise<void>;
    dispose: () => void;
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

function looksLikeBlock(body: string, status: number): boolean {
    if (status === 403 || status === 429 || status === 503) return true;
    if (body.includes('_cf_chl_opt') || body.includes('captcha-delivery')) return true;
    // Only reject truly empty responses — some valid hops (the search
    // resolver) return small XML documents, so no size heuristic here.
    if (!body || body.length < 50) return true;
    return false;
}

async function pause(attempt: number): Promise<void> {
    await new Promise((r) => setTimeout(r, 700 * attempt + Math.floor(Math.random() * 600)));
}

/** One guarded attempt on a specific session state. */
async function fetchOnSession(
    url: string,
    jar: CookieJar,
    proxyUrl: string | undefined,
): Promise<FetchResult> {
    try {
        const response = await gotScraping({
            url,
            cookieJar: jar,
            proxyUrl,
            timeout: { request: REQUEST_TIMEOUT_MS },
            retry: { limit: 0 },
            throwHttpErrors: false,
            http2: false,
            headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'] },
            headers: {
                'User-Agent': USER_AGENT,
                'Accept-Language': 'fr-FR,fr;q=0.9',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                Referer: `${WEB}/`,
            },
        });
        const status = response.statusCode ?? 0;
        const body = String(response.body ?? '');
        return { ok: status >= 200 && status < 400 && !looksLikeBlock(body, status), status, body, finalUrl: response.url ?? url };
    } catch {
        return { ok: false, status: 0, body: '', finalUrl: url };
    }
}

/** Collect contact details from a business's own website (shared by client and lanes). */
async function collectWebsiteContacts(
    fetchExternal: (url: string, timeoutMs?: number) => Promise<string | null>,
    website: string,
): Promise<WebsiteContactResult> {
    const merged: WebsiteContactResult = { emails: [], phones: [], socials: {} };
    const homepage = await fetchExternal(website);
    if (!homepage) return merged;

    const home = extractContactsFromHtml(homepage);
    merged.emails.push(...home.emails);
    merged.phones.push(...home.phones);
    for (const [k, v] of Object.entries(home.socials)) {
        if (v && !merged.socials[k]) merged.socials[k] = v;
    }

    // Emails are the scarce resource; phones already come from the listing.
    // Enough on the homepage — most French SMB sites list contacts there.
    if (merged.emails.length) return merged;

    let origin: string;
    try {
        origin = new URL(website).origin;
    } catch {
        return merged;
    }
    for (const path of contactPagePaths()) {
        if (merged.emails.length) break;
        const page = await fetchExternal(`${origin}${path}`, 8_000);
        if (!page) continue;
        const found = extractContactsFromHtml(page);
        merged.emails.push(...found.emails);
        merged.phones.push(...found.phones);
        for (const [k, v] of Object.entries(found.socials)) {
            if (v && !merged.socials[k]) merged.socials[k] = v;
        }
    }

    merged.emails = [...new Set(merged.emails)].slice(0, 5);
    merged.phones = [...new Set(merged.phones)].slice(0, 5);
    return merged;
}

export class PagesJaunesClient {
    private getProxyUrl?: () => Promise<string | undefined>;
    private log?: (message: string) => void;
    private jar = new CookieJar();
    private warmedUp = false;
    private sharedBrowser: Browser | null = null;
    private browserInFlight: Promise<Browser> | null = null;
    /** One pinned proxy session per warm epoch — cookies and exit stay paired. */
    private epochProxyUrl: string | undefined;
    /** Warm-ups in flight, and the queue waiting for a slot. */
    private warmActive = 0;
    private readonly warmQueue: Array<() => void> = [];
    /** Reusable lanes so parallel workers keep stable identities. */
    private lanePool: Array<{ lane: FetchLane; warmedAt: number }> = [];

    constructor(opts: PagesJaunesClientOptions = {}) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    /** The shared Chromium process — launched once, reused by every warm-up. */
    private async getSharedBrowser(): Promise<Browser> {
        if (this.sharedBrowser) return this.sharedBrowser;
        if (!this.browserInFlight) {
            this.browserInFlight = chromium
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
                    this.browserInFlight = null;
                });
        }
        return this.browserInFlight;
    }

    /** Run a warm-up, allowing only WARM_CONCURRENCY of them to overlap. */
    private async withWarmSlot<T>(fn: () => Promise<T>): Promise<T> {
        if (this.warmActive >= WARM_CONCURRENCY) {
            await new Promise<void>((resolve) => this.warmQueue.push(resolve));
        }
        this.warmActive += 1;
        try {
            return await fn();
        } finally {
            this.warmActive -= 1;
            const next = this.warmQueue.shift();
            if (next) next();
        }
    }

    /**
     * One browser pass fills a cookie jar **through the given session** — the
     * same exit the lane's fetches will use, so identity stays coherent.
     * Heavy assets are blocked, so a pass costs a fraction of a full page load.
     */
    private async warmJarInto(jar: CookieJar, proxyUrl: string | undefined): Promise<number> {
        const run = async (): Promise<number> => {
            let cookieCount = 0;
            try {
                const browser = await this.getSharedBrowser();
                const contextOptions: Parameters<Browser['newContext']>[0] = {
                    userAgent: USER_AGENT,
                    locale: 'fr-FR',
                    extraHTTPHeaders: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
                };
                if (proxyUrl) contextOptions.proxy = toPlaywrightProxy(proxyUrl);
                const ctx = await browser.newContext(contextOptions);
                const page = await ctx.newPage();
                // The session identity comes from the document and its scripts.
                // Images, media and fonts would only add transfer cost + wait.
                await page.route('**/*', async (route) => {
                    const type = route.request().resourceType();
                    if (type === 'image' || type === 'media' || type === 'font') {
                        await route.abort().catch(() => {});
                        return;
                    }
                    await route.continue().catch(() => {});
                });
                await page
                    .goto(`${WEB}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
                    .catch(() => {});
                const cookies = await collectWarmCookies(ctx);
                for (const c of cookies) {
                    try {
                        jar.setCookieSync(
                            `${c.name}=${c.value}; Domain=.pagesjaunes.fr; Path=/`,
                            `${WEB}/`,
                        );
                    } catch {
                        /* skip malformed cookie */
                    }
                }
                cookieCount = cookies.length;
                try {
                    await ctx.close();
                } catch {
                    /* ignore */
                }
            } catch {
                // Soft-fail: collection still attempts with whatever it has.
            }
            if (cookieCount === 0) {
                this.log?.('Session warm-up was inconclusive — proceeding anyway');
            }
            return cookieCount;
        };
        // A few warm-ups may overlap so several workers become ready at once;
        // each one is a single lightweight pass.
        const warmed = this.withWarmSlot(run);
        // Safety valve: never let a lane wait forever behind a stuck warm-up.
        return Promise.race([
            warmed,
            new Promise<number>((resolve) => setTimeout(() => resolve(0), LANE_WARM_TIMEOUT_MS)),
        ]);
    }

    /** One browser pass to establish the main session, then the fast path serves all data. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log?.('Establishing a fresh session…');
        // Pin ONE proxy session for the whole warm epoch: the browser harvests
        // cookies through this same exit the fetches will use.
        this.epochProxyUrl = (await this.getProxyUrl?.().catch(() => undefined)) ?? undefined;
        try {
            // Ensure the browser exists before the serialized warm pass.
            await this.getSharedBrowser();
            const cookies = await this.warmJarInto(this.jar, this.epochProxyUrl);
            if (cookies > 0) this.log?.('Session ready');
        } catch {
            this.log?.('Session ready');
        }
        this.warmedUp = true;
    }

    /** The pinned epoch session — rotation happens only via rotateEpoch(). */
    private currentProxyUrl(): Promise<string | undefined> {
        if (this.epochProxyUrl) return Promise.resolve(this.epochProxyUrl);
        return (this.getProxyUrl?.().catch(() => undefined)) ?? Promise.resolve(undefined);
    }

    /** Fresh session + fresh exit after a block; the cookie jar is re-warmed. */
    private async rotateEpoch(): Promise<void> {
        this.epochProxyUrl = (await this.getProxyUrl?.().catch(() => undefined)) ?? undefined;
        this.jar = new CookieJar();
        this.warmedUp = false;
        await this.warmUp();
    }

    /**
     * One guarded fetch on the main path. The first soft block re-warms on a
     * fresh pinned session; later attempts rotate before each try.
     */
    async fetchHtml(url: string): Promise<FetchResult> {
        for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
            const proxyUrl = await this.currentProxyUrl();
            const result = await fetchOnSession(url, this.jar, proxyUrl);
            if (result.ok && result.body) {
                return result;
            }
            if (attempt === 1) {
                // Cookies may be stale — rebuild the session once.
                await this.rotateEpoch().catch(() => undefined);
            } else {
                await pause(attempt);
            }
        }
        return { ok: false, status: 0, body: '', finalUrl: url };
    }

    /**
     * Fetch any external page (a business's own website) best-effort using
     * the current session's proxy. Never triggers a session warm-up —
     * enrichment must not pay for a cold start. Returns null on any failure.
     */
    async fetchExternal(url: string, timeoutMs = 10_000): Promise<string | null> {
        if (!/^https?:\/\//i.test(url)) return null;
        try {
            const proxyUrl = await this.currentProxyUrl();
            const response = await gotScraping({
                url,
                proxyUrl,
                timeout: { request: timeoutMs },
                retry: { limit: 1 },
                throwHttpErrors: false,
                http2: false,
                useHeaderGenerator: true,
                headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'] },
                headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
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

    /**
     * Collect contact details from a business's own website: homepage first,
     * then the usual contact/legal pages when the homepage is not enough.
     * Best-effort at every step — an unreachable site simply yields less.
     */
    async fetchWebsiteContacts(website: string): Promise<WebsiteContactResult> {
        return collectWebsiteContacts((url, timeoutMs) => this.fetchExternal(url, timeoutMs), website);
    }

    /**
     * Resolve an activity + place into search results.
     *
     * The search hop answers in two shapes:
     *  - an XML redirect with the canonical city/activity listing path, or
     *  - the full results page itself (listing HTML, parseable directly).
     *
     * Both are used; only an unusable response triggers a retry on a fresh
     * session.
     */
    async resolveSearch(
        activity: string,
        location: string,
    ): Promise<{ listingPath: string | null; firstPageHtml: string | null }> {
        const qs = new URLSearchParams({
            quoiqui: activity,
            ou: location,
            univers: 'pagesjaunes',
            idOu: '',
        });
        for (let i = 1; i <= RESOLVER_ATTEMPTS; i += 1) {
            const res = await this.fetchHtml(`${WEB}/ajax/pagesjaunes/recherche?${qs.toString()}`);
            if (res.ok && res.body) {
                // Shape 1: XML redirect to the canonical path.
                const m = res.body.match(/<location>([^<]+)<\/location>/i);
                if (m && m[1].startsWith('/')) {
                    return { listingPath: m[1], firstPageHtml: null };
                }
                // Shape 2: the results page itself.
                if (parseListingItems(res.body).length > 0) {
                    return { listingPath: null, firstPageHtml: res.body };
                }
            }
            // Unusable response — rebuild the session before the next attempt.
            await this.rotateEpoch().catch(() => undefined);
        }
        return { listingPath: null, firstPageHtml: null };
    }

    /**
     * Create a dedicated fetch lane for one enrichment worker: own session,
     * own cookies, own exit. Warm-ups serialize behind the shared browser;
     * the lane then fetches independently of every other worker.
     */
    async createLane(_laneIndex: number): Promise<FetchLane> {
        let jar = new CookieJar();
        let sessionProxy = (await this.getProxyUrl?.().catch(() => undefined)) ?? undefined;

        const rewarm = async (): Promise<void> => {
            sessionProxy = (await this.getProxyUrl?.().catch(() => undefined)) ?? undefined;
            jar = new CookieJar();
            await this.warmJarInto(jar, sessionProxy);
        };

        // Warm the lane before first use so its first fetch is fast —
        // through the very session the lane's fetches will ride.
        await this.getSharedBrowser().catch(() => undefined);
        await this.warmJarInto(jar, sessionProxy);

        const fetchLaneHtml = async (url: string): Promise<FetchResult> => {
            for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
                const result = await fetchOnSession(url, jar, sessionProxy);
                if (result.ok && result.body) {
                    return result;
                }
                if (attempt <= 2) {
                    // This lane's session burned — rebuild only this lane.
                    await rewarm();
                } else {
                    await pause(attempt);
                }
            }
            return { ok: false, status: 0, body: '', finalUrl: url };
        };

        const fetchLaneExternal = async (url: string, timeoutMs = 10_000): Promise<string | null> => {
            if (!/^https?:\/\//i.test(url)) return null;
            try {
                const response = await gotScraping({
                    url,
                    proxyUrl: sessionProxy,
                    timeout: { request: timeoutMs },
                    retry: { limit: 1 },
                    throwHttpErrors: false,
                    http2: false,
                    useHeaderGenerator: true,
                    headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'] },
                    headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
                });
                const status = response.statusCode ?? 0;
                if (status >= 400) return null;
                const html = String(response.body ?? '');
                if (html.length < 200) return null;
                return html.length > 600_000 ? html.slice(0, 600_000) : html;
            } catch {
                return null;
            }
        };

        return {
            fetchHtml: fetchLaneHtml,
            fetchWebsiteContacts: (website: string) =>
                collectWebsiteContacts(fetchLaneExternal, website),
            refresh: rewarm,
            dispose: () => {
                jar = new CookieJar();
                sessionProxy = undefined;
            },
        };
    }

    /**
     * Acquire a lane for an enrichment worker. Cached lanes are reused
     * across tasks — a warmed session is kept until it ages past
     * LANE_MAX_AGE_MS, at which point it is refreshed in place (same lane
     * object, new session) so multi-task runs never re-warm from scratch.
     */
    async acquireLane(laneIndex: number): Promise<FetchLane> {
        const cached = this.lanePool.pop();
        if (cached) {
            if (Date.now() - cached.warmedAt <= LANE_MAX_AGE_MS) {
                return cached.lane;
            }
            // Aged session: refresh it once here rather than letting the
            // first fetch on a stale identity fail and self-heal.
            try {
                await cached.lane.refresh();
            } catch {
                /* the lane still self-heals on its first fetch */
            }
            return cached.lane;
        }
        return this.createLane(laneIndex);
    }

    /** Return a lane to the cache for reuse by later tasks. */
    releaseLane(lane: FetchLane): void {
        this.lanePool.push({ lane, warmedAt: Date.now() });
    }

    async dispose(): Promise<void> {
        this.lanePool = [];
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

export function slugify(input: string): string {
    return input
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** Canonical listing URL for a page number. */
export function listingPageUrl(listingPath: string, page: number): string {
    if (page <= 1) return `${WEB}${listingPath}`;
    return `${WEB}${listingPath}${listingPath.includes('?') ? '&' : '?'}page=${page}`;
}

/** Canonical profile URL from a numeric id (zero padding is required). */
export function profileUrlFor(proId: string): string {
    return `${WEB}/pros/${proId}`;
}

/** Extract the numeric id from any profile URL. */
export function extractProId(url: string): string | null {
    const m = url.match(/\/pros\/(\d+)/);
    return m ? m[1] : null;
}
