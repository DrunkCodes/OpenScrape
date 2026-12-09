/**
 * StockX collection core.
 *
 * StockX serves its catalog only to a genuine, fully-rendered session, so this
 * client keeps ONE reusable session for the whole run and reads the structured
 * catalog feed that session itself produces while a view renders, plus a
 * rendered-page read as a safety net.
 *
 * Navigation policy (measured against the live site):
 *  - The run seeds one search view, then moves between search and product
 *    views in-session. That path is stable and fast.
 *  - Brand / category / browse views render reliably as full page loads, so
 *    those are loaded directly.
 *  - A refused view can leave the session unusable; when that is detected the
 *    client starts a clean session and retries once.
 *
 * Nothing is duplicated: search cards stream immediately, and details enrich
 * the very same row only when the user asks for them.
 *
 * Never surfaces raw errors or connection details: callers present sanitized,
 * user-facing messages only.
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

const BASE = 'https://stockx.com';
const SEED_VIEW = `${BASE}/search?s=sneakers`;

/** A parsed catalog card. */
export interface ProductTile {
    slug: string | null;
    url: string;
    title: string | null;
    ask_price: number | null;
    all_in_price: number | null;
    image_url: string | null;
    price_label: string | null;
    badges: string[];
    size: string | null;
    vertical: string | null;
    sponsored: boolean | null;
}

export interface SearchResult {
    listings: ProductTile[];
    moreAvailable: boolean;
}

/** Structured catalog record for a single product. */
export interface ProductRecord {
    product: Record<string, unknown>;
    market: Record<string, unknown> | null;
    listings: Record<string, unknown>[];
    url: string;
}

export interface StockXClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

type ViewKind = 'search' | 'product' | 'page';

function parseProxy(proxyUrl: string | undefined): { server: string; username?: string; password?: string } | undefined {
    if (!proxyUrl) return undefined;
    try {
        const u = new URL(proxyUrl);
        return {
            server: `${u.protocol}//${u.host}`,
            username: u.username ? decodeURIComponent(u.username) : undefined,
            password: u.password ? decodeURIComponent(u.password) : undefined,
        };
    } catch {
        return undefined;
    }
}

function toNumber(v: unknown): number | null {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
        const n = Number.parseFloat(v.replace(/[^0-9.]/g, ''));
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

const REFUSED_TITLE_RE = /^\s*(just a moment|attention required|checking your browser|enable javascript|error\b)/i;

/**
 * Third-party tags that never carry catalog data. Skipping them keeps the run
 * lighter and faster, and keeps the bytes that matter off the shared route.
 */
const SKIPPED_HOSTS = [
    'google-analytics.com',
    'googletagmanager.com',
    'doubleclick.net',
    'googlesyndication.com',
    'googleadservices.com',
    'facebook.net',
    'facebook.com',
    'hotjar.com',
    'hotjar.io',
    'segment.io',
    'segment.com',
    'mixpanel.com',
    'amplitude.com',
    'sentry.io',
    'sentry-cdn.com',
    'newrelic.com',
    'nr-data.net',
    'braze.com',
    'optimizely.com',
    'criteo.com',
    'criteo.net',
    'taboola.com',
    'outbrain.com',
    'bing.com',
    'clarity.ms',
    'tiktok.com',
    'pinterest.com',
    'snapchat.com',
    'twitter.com',
    'adsrvr.org',
    'rubiconproject.com',
    'pubmatic.com',
    'casalemedia.com',
    'moatads.com',
    'yieldmo.com',
    'quantcast.com',
    'yandex.ru',
    'chartbeat.com',
    'crazyegg.com',
    'fullstory.com',
    'luckyorange.com',
    'mouseflow.com',
    'smartlook.com',
];

/** True when a request carries nothing this Actor reads. */
function isSkippableRequest(url: string, resourceType: string): boolean {
    // Image bytes, video and font files are never read — only their addresses are.
    if (resourceType === 'image' || resourceType === 'media' || resourceType === 'font') return true;
    try {
        const host = new URL(url).hostname.toLowerCase();
        return SKIPPED_HOSTS.some((skipped) => host === skipped || host.endsWith(`.${skipped}`));
    } catch {
        return false;
    }
}
const EMPTY_NOTICE_PATTERN = /no results|no products|nothing found|we couldn'?t find/i;

/**
 * Per-item reading strategy.
 *
 * Opening a view for every item costs one full view render per item, which
 * dominates a run once enrichment is switched on. A live session exposes the
 * same catalog records to plain calls made from inside the page, so reading an
 * item can be two calls instead of a whole view — and those calls run in
 * parallel. Everything stays on the routed, session-trusted path.
 *
 * The shapes are learned from the session itself rather than hard-coded, so a
 * catalog change degrades to the view path instead of breaking.
 */
const DIRECT_OPERATIONS = ['GetProduct', 'GetMarketData'] as const;
type DirectOperation = (typeof DIRECT_OPERATIONS)[number];

/** Items read at once on the direct path. */
const DIRECT_BATCH_SIZE = 5;
/** Consecutive fruitless batches before the view path takes over for good. */
const DIRECT_FAILURE_LIMIT = 3;

interface RequestTemplate {
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
}

/**
 * In-page reader for the direct path. Sent as source text for the same reason
 * as {@link READ_TILES_SCRIPT}: a bundled reader would carry build-tool
 * helpers that do not exist in the page.
 */
function buildDirectReadScript(payloadJson: string, slugsJson: string): string {
    return `(async () => {
    const TEMPLATES = ${payloadJson};
    const SLUGS = ${slugsJson};
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const build = (operation, slug) => {
        const template = TEMPLATES[operation];
        if (!template) return null;
        const body = JSON.parse(JSON.stringify(template.body));
        body.variables = body.variables || {};
        body.variables.id = slug;
        return { url: template.url, headers: template.headers, body: JSON.stringify(body) };
    };

    const post = async (spec) => {
        if (!spec) return null;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const response = await fetch(spec.url, {
                    method: 'POST',
                    headers: spec.headers,
                    body: spec.body,
                    credentials: 'omit'
                });
                if (response.status !== 200) {
                    await pause(300);
                    continue;
                }
                const parsed = await response.json();
                if (parsed && parsed.data && parsed.data.product) return parsed.data.product;
                return null;
            } catch (error) {
                await pause(300);
            }
        }
        return null;
    };

    const out = {};
    await Promise.all(SLUGS.map(async (slug) => {
        const pair = await Promise.all([
            post(build('GetProduct', slug)),
            post(build('GetMarketData', slug))
        ]);
        const product = pair[0];
        const marketHolder = pair[1];
        const market = marketHolder && marketHolder.market ? marketHolder.market : null;
        out[slug] = { product: product || null, market: market };
    }));
    return out;
})()`;
}

export class StockXClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private browser: Browser | null = null;
    private context: BrowserContext | null = null;
    private page: Page | null = null;
    private warmedUp = false;
    /** Latest structured catalog payloads the running session produced. */
    private captured = new Map<string, Record<string, unknown>>();
    /** Request shapes this session used, learned from the session itself. */
    private templates = new Map<DirectOperation, RequestTemplate>();
    private directFailures = 0;
    private directDisabled = false;

    constructor(opts: StockXClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    /* ── Session lifecycle ─────────────────────────────────── */

    private async launchBrowser(proxy: ReturnType<typeof parseProxy>): Promise<Browser> {
        const args = [
            '--disable-blink-features=AutomationControlled',
            '--no-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
        ];

        // Prefer the bundled engine, then any installed fallback.
        const attempts: Array<{ channel?: 'chrome' | 'msedge' }> = [{}, { channel: 'chrome' }, { channel: 'msedge' }];
        let lastError: unknown;
        for (const attempt of attempts) {
            try {
                return await chromium.launch({ ...attempt, headless: true, proxy, args });
            } catch (error) {
                lastError = error;
            }
        }
        throw lastError instanceof Error ? lastError : new Error('Session unavailable');
    }

    private async ensureSession(): Promise<Page> {
        if (this.page && this.browser?.isConnected()) return this.page;

        const proxy = parseProxy(await this.getProxyUrl());
        const browser = await this.launchBrowser(proxy);
        const context = await browser.newContext({
            userAgent:
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            locale: 'en-US',
            viewport: { width: 1366, height: 900 },
            timezoneId: 'America/New_York',
        });
        await context.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        // Keep the page light: tag managers, ad exchanges and pure media never
        // carry catalog data, and every byte crosses a metered residential route.
        await context.route('**/*', (route) => {
            const request = route.request();
            if (isSkippableRequest(request.url(), request.resourceType())) {
                void route.abort();
                return;
            }
            void route.continue();
        });

        const page = await context.newPage();
        page.setDefaultTimeout(45_000);
        page.setDefaultNavigationTimeout(60_000);

        // Keep the structured catalog payloads this session produces.
        page.on('response', (response) => {
            void (async () => {
                try {
                    if (!response.url().includes('stockx.com')) return;
                    const contentType = response.headers()['content-type'] ?? '';
                    if (!contentType.includes('json')) return;
                    const operation = response.request().headers()['x-operation-name'];
                    if (!operation) return;
                    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
                    if (body && typeof body === 'object') this.captured.set(operation, body);
                } catch {
                    /* best effort */
                }
            })();
        });

        // Learn how this session asks for a single item, so later items can
        // use the same call shape directly.
        page.on('request', (request) => {
            try {
                const operation = request.headers()['x-operation-name'] as DirectOperation | undefined;
                if (!operation || !DIRECT_OPERATIONS.includes(operation)) return;
                if (this.templates.has(operation)) return;
                const body = request.postData();
                if (!body) return;
                const headers = { ...request.headers() };
                // Length and destination are recomputed for every call.
                delete headers['content-length'];
                delete headers['host'];
                this.templates.set(operation, {
                    url: request.url(),
                    headers: headers as Record<string, string>,
                    body: JSON.parse(body) as Record<string, unknown>,
                });
            } catch {
                /* best effort — the view path still works */
            }
        });

        this.browser = browser;
        this.context = context;
        this.page = page;
        return page;
    }

    /**
     * Seed the session on a live catalog view, replacing it if it was refused.
     * Pass the view the run is about to read so the first keyword is not paid
     * for twice.
     */
    async warmUp(seedUrl = SEED_VIEW): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');

        for (let attempt = 0; attempt < 3; attempt++) {
            const loaded = await this.openDocument(seedUrl);
            if (loaded && (await this.hasTiles())) {
                this.warmedUp = true;
                this.log('Catalog session ready');
                return;
            }
            await this.resetSession();
        }

        this.log('Session warm-up was inconclusive — proceeding anyway');
    }

    async close(): Promise<void> {
        try {
            await this.page?.close();
            await this.context?.close();
            await this.browser?.close();
        } catch {
            /* ignore */
        }
        this.page = null;
        this.context = null;
        this.browser = null;
    }

    /** Drop the current session so the next read starts from a clean one. */
    private async resetSession(): Promise<void> {
        await this.close();
        this.warmedUp = false;
        // A new session carries its own identity, so the learned call shapes are
        // re-learned from it rather than reused.
        this.templates.clear();
    }

    /* ── Session state ─────────────────────────────────────── */

    /** True while the current view is an interstitial or a refusal page. */
    private async isBlocked(): Promise<boolean> {
        const page = this.page;
        if (!page) return true;
        const url = page.url();
        if (!url || url === 'about:blank') return true;
        const title = await page.title().catch(() => '');
        if (REFUSED_TITLE_RE.test(title)) return true;
        const errorNodes = await page
            .locator('[data-testid="AppError"], [data-testid="ErrorPage"]')
            .count()
            .catch(() => 0);
        return errorNodes > 0;
    }

    /** True when a listing view came back empty on purpose. */
    private async hasNoResultsNotice(): Promise<boolean> {
        const page = this.page;
        if (!page) return false;
        const notice = await page
            .getByText(EMPTY_NOTICE_PATTERN)
            .count()
            .catch(() => 0);
        return notice > 0;
    }

    /** Wait until the view has rendered its catalog cards or product details. */
    private async waitForRender(options: { product?: boolean; timeoutMs?: number } = {}): Promise<boolean> {
        const page = this.page;
        if (!page) return false;
        const selector = options.product
            ? '[data-testid^="pdp-hero"]'
            : '[data-testid="productTile"], [data-testid^="pdp-hero"], [data-testid^="browse"]';
        const deadline = Date.now() + (options.timeoutMs ?? 30_000);

        while (Date.now() < deadline) {
            const ready = await page.locator(selector).count().catch(() => 0);
            if (ready > 0) return true;
            await page.waitForTimeout(600);
        }
        return false;
    }

    private async hasTiles(): Promise<boolean> {
        const page = this.page;
        if (!page) return false;
        const count = await page.locator('[data-testid="productTile"]').count().catch(() => 0);
        return count > 0;
    }

    /* ── Navigation ────────────────────────────────────────── */

    private classify(pathname: string): ViewKind {
        const path = pathname.replace(/\/+$/, '') || '/';
        if (/^\/search/i.test(path)) return 'search';
        if (path === '/' || /^\/(brands|category|browse|collections|dp|sell|live|listings)/i.test(path)) return 'page';
        return 'product';
    }

    /** Load a view as its own page. Returns false when the view was refused. */
    private async openDocument(url: string): Promise<boolean> {
        const page = await this.ensureSession();
        let status = 0;
        try {
            const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
            status = response?.status() ?? 0;
        } catch {
            /* handled below */
        }

        // A hard refusal needs no waiting. A challenge page, by contrast, often
        // clears itself a few seconds after it renders, so it is worth waiting for.
        if (status >= 400) {
            const title = (await page.title().catch(() => '')) ?? '';
            const challengeLike = /^\s*(just a moment|attention|checking|enable javascript)/i.test(title) || !title.trim();
            if (!challengeLike) return false;
        }

        await this.waitForRender({ timeoutMs: 20_000 });
        return !(await this.isBlocked());
    }

    /** Wait until the running app is hydrated enough to accept an in-session move. */
    private async waitForAppReady(timeoutMs: number): Promise<void> {
        const page = this.page;
        if (!page) return;
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const ready = await page
                .evaluate(() => {
                    if (document.readyState !== 'complete') return false;
                    const app = window as unknown as { next?: { router?: { push?: unknown } } };
                    return typeof app.next?.router?.push === 'function';
                })
                .catch(() => false);
            if (ready) return;
            await page.waitForTimeout(250);
        }
    }

    /** Compare two locations while ignoring transient security parameters. */
    private normalizeLocation(value: string): string {
        try {
            const parsed = new URL(value);
            for (const key of [...parsed.searchParams.keys()]) {
                if (key.startsWith('__cf')) parsed.searchParams.delete(key);
            }
            const path = parsed.pathname.replace(/\/+$/, '');
            return `${path}${parsed.search}` || '/';
        } catch {
            return value;
        }
    }

    /** Move to another view inside the running session. */
    private async navigateInSession(path: string): Promise<boolean> {
        const page = this.page;
        if (!page) return false;
        const target = this.normalizeLocation(`${BASE}${path.startsWith('/') ? path : `/${path}`}`);
        // The session may already be parked on the requested view.
        if (this.normalizeLocation(page.url()) === target && !(await this.isBlocked())) return true;

        for (let attempt = 0; attempt < 3; attempt++) {
            await this.waitForAppReady(6_000);

            const accepted = await page
                .evaluate((href) => {
                    const app = window as unknown as {
                        next?: { router?: { push?: (target: string) => unknown } };
                    };
                    const router = app.next?.router;
                    if (router && typeof router.push === 'function') {
                        // The router must be invoked on its own instance.
                        router.push(href);
                        return 'router';
                    }
                    const anchor = document.createElement('a');
                    anchor.href = href;
                    anchor.style.display = 'none';
                    document.body.appendChild(anchor);
                    anchor.click();
                    anchor.remove();
                    return 'anchor';
                }, path)
                .catch(() => 'none');

            if (accepted === 'none') {
                // The view is no longer a live app page — a page load is the only way forward.
                return false;
            }

            const deadline = Date.now() + 12_000;
            while (Date.now() < deadline) {
                await page.waitForTimeout(400);
                if (this.normalizeLocation(page.url()) === target) return true;
            }
        }
        return false;
    }

    private pathnameOf(url: string): string {
        try {
            return new URL(url).pathname;
        } catch {
            return url;
        }
    }

    private pathOf(url: string): string {
        try {
            const target = new URL(url);
            return `${target.pathname}${target.search}`;
        } catch {
            return url;
        }
    }

    /**
     * Park the session on a product view so it can be read. A refused view
     * leaves the session unusable, so a refusal starts a clean session.
     */
    private async openProductView(url: string): Promise<void> {
        const path = this.pathOf(url);

        for (let attempt = 0; attempt < 3; attempt++) {
            if (attempt > 0 && (await this.isBlocked())) await this.resetSession();
            await this.warmUp();
            this.captured.clear();

            // Landing on the address is enough. The caller then waits for the
            // item's own record, which arrives independently of hero rendering.
            if (await this.navigateInSession(path)) return;

            await this.openDocument(url);
            await this.waitForRender({ product: true, timeoutMs: 10_000 });
            if (!(await this.isBlocked())) return;
        }
    }

    /* ── Catalog reads ─────────────────────────────────────── */

    /** Scroll the catalog until enough cards are present. */
    private async scrollForTiles(desired: number): Promise<void> {
        const page = this.page;
        if (!page) return;
        let previous = 0;
        for (let i = 0; i < 12; i++) {
            const count = await page.locator('[data-testid="productTile"]').count().catch(() => 0);
            if (count >= desired || (i > 1 && count === previous)) return;
            previous = count;
            await page.evaluate(() => window.scrollBy(0, document.body.scrollHeight)).catch(() => undefined);
            await page.waitForTimeout(1200);
        }
    }

    /** Read the catalog cards the view has rendered. */
    private async readTiles(desired: number): Promise<ProductTile[]> {
        const page = await this.ensureSession();
        let scrolled = false;

        // Cards hydrate one by one, so read in-page until the grid fills.
        for (let attempt = 0; attempt < 10; attempt++) {
            if (!scrolled) {
                await this.scrollForTiles(desired);
                scrolled = true;
            }
            const tiles = (await page.evaluate(READ_TILES_SCRIPT).catch(() => [])) as ProductTile[];
            if (tiles.length) return tiles;
            await page.waitForTimeout(500);
        }

        // Safety net: fall back to reading and parsing the rendered document.
        const html = (await this.page?.content().catch(() => '')) ?? '';
        return parseTiles(html);
    }

    /** The keyword a catalog view is currently showing, when it is a search. */
    private async currentQuery(): Promise<string | null> {
        const page = this.page;
        if (!page) return null;
        try {
            const value = new URL(page.url()).searchParams.get('s');
            return value ? value.trim().toLowerCase() : null;
        } catch {
            return null;
        }
    }

    /** The addresses of the cards the view is showing right now. */
    private async currentSlugs(): Promise<string[]> {
        const page = this.page;
        if (!page) return [];
        return ((await page.evaluate(READ_SLUGS_SCRIPT).catch(() => null)) as string[] | null) ?? [];
    }

    /**
     * Wait until the view stops showing the previous set of results.
     *
     * A catalog view keeps its previous cards on screen until the new ones
     * render, so reading straight after a move would return the previous
     * keyword's results. Ordering changes on the same keyword are exempt: there
     * the cards are expected to match.
     */
    private async waitForResultsToChange(
        previousQuery: string | null,
        previousSlugs: string[],
        timeoutMs = 15_000,
    ): Promise<void> {
        const page = this.page;
        if (!page || !previousSlugs.length) return;

        const query = await this.currentQuery();
        if (query !== null && previousQuery !== null && query === previousQuery) return;

        const before = previousSlugs.join(',');
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const now = await this.currentSlugs();
            if (now.length && now.join(',') !== before) return;
            await page.waitForTimeout(200);
        }
    }

    /**
     * Load a listing view and return its cards. Search and product routes move
     * inside the running session; catalog pages load as their own page. An
     * empty result is accepted only when the site says so — otherwise the view
     * was refused and is retried, starting a clean session when needed.
     */
    private async readListingTiles(url: string, desired: number): Promise<ProductTile[]> {
        const kind = this.classify(this.pathnameOf(url));
        const attempts = kind === 'page' ? 3 : 3;
        const path = this.pathOf(url);
        let tiles: ProductTile[] = [];

        for (let attempt = 0; attempt < attempts; attempt++) {
            if (attempt > 0 && (await this.isBlocked())) await this.resetSession();
            // Seed on the view we are about to read, so the first keyword is not
            // rendered once for setup and again for the read.
            const seededHere = !this.warmedUp;
            await this.warmUp(url);
            this.captured.clear();

            // What the view is showing before the move, so a stale set of
            // results cannot be mistaken for this view's own results.
            const previousQuery = seededHere ? null : await this.currentQuery();
            const previousSlugs = seededHere ? [] : await this.currentSlugs();

            let movedInSession = false;
            if (kind === 'page') {
                // A move inside the session is the last resort for catalog pages.
                if (attempt === attempts - 1) movedInSession = await this.navigateInSession(path);
                else await this.openDocument(url);
            } else if (await this.navigateInSession(path)) {
                movedInSession = true;
            } else {
                await this.openDocument(url);
            }

            await this.waitForRender({ timeoutMs: 25_000 });
            if (movedInSession) await this.waitForResultsToChange(previousQuery, previousSlugs);
            tiles = await this.readTiles(desired);
            if (tiles.length) return tiles;
            if (await this.isBlocked()) continue;
            if (await this.hasNoResultsNotice()) return tiles;
        }
        return tiles;
    }

    async searchProducts(
        query: string,
        options: {
            sortBy?: string;
            brand?: string;
            minPrice?: number;
            maxPrice?: number;
            limit?: number;
        } = {},
    ): Promise<SearchResult> {
        const desired = Math.min(Math.max(options.limit ?? 60, 1), 200);
        const searchUrl = (withSort: boolean): string => {
            const params = new URLSearchParams({ s: query });
            if (withSort && options.sortBy) params.set('sort', options.sortBy);
            return `${BASE}/search?${params.toString()}`;
        };

        let tiles = await this.readListingTiles(searchUrl(true), desired);
        if (!tiles.length && options.sortBy) {
            // The requested ordering itself may not be accepted — fall back to
            // the default ordering so the keyword still returns its cards.
            tiles = await this.readListingTiles(searchUrl(false), desired);
        }

        // Filters that are not part of the catalog URL are applied to the cards.
        if (options.brand) {
            const brand = options.brand.trim().toLowerCase();
            if (brand) tiles = tiles.filter((tile) => (tile.title ?? '').toLowerCase().includes(brand));
        }
        if (options.minPrice != null) tiles = tiles.filter((tile) => (tile.ask_price ?? 0) >= options.minPrice!);
        if (options.maxPrice != null) tiles = tiles.filter((tile) => (tile.ask_price ?? Number.MAX_SAFE_INTEGER) <= options.maxPrice!);

        return { listings: tiles, moreAvailable: tiles.length >= desired };
    }

    async getBrandListings(brand: string, _maxId?: string, limit = 60): Promise<SearchResult> {
        const desired = Math.min(Math.max(limit, 1), 200);
        const slug = brand.trim().toLowerCase().replace(/\s+/g, '-');
        const tiles = await this.readListingTiles(`${BASE}/brands/${encodeURIComponent(slug)}`, desired);
        return { listings: tiles, moreAvailable: tiles.length >= desired };
    }

    async fetchCatalogPage(url: string, limit = 60): Promise<SearchResult> {
        const desired = Math.min(Math.max(limit, 1), 200);
        const tiles = await this.readListingTiles(url, desired);
        return { listings: tiles, moreAvailable: tiles.length >= desired };
    }

    /* ── Product records ───────────────────────────────────── */

    /** Resolve any accepted identifier into its address, path and slug. */
    private resolveTarget(identifier: string): { target: string; slug: string | null; url: string } {
        const url = identifier.startsWith('http') ? identifier : `${BASE}/${identifier.replace(/^\//, '')}`;
        let path = `/${identifier.replace(/^\//, '')}`;
        try {
            const parsed = new URL(url);
            path = `${parsed.pathname}${parsed.search}`;
        } catch {
            /* keep the raw path */
        }
        const slug = path.replace(/\/+$/, '').split('?')[0].split('/').pop() || null;
        return { target: identifier, slug, url };
    }

    /** True when this session can read items without opening a view for each. */
    private canReadDirect(): boolean {
        if (this.directDisabled) return false;
        if (!this.page || !this.browser?.isConnected()) return false;
        return DIRECT_OPERATIONS.every((operation) => this.templates.has(operation));
    }

    /** Track whether direct reads are working, and give up on them if not. */
    private noteDirectOutcome(anySuccess: boolean): void {
        if (anySuccess) {
            this.directFailures = 0;
            return;
        }
        this.directFailures += 1;
        if (this.directFailures >= DIRECT_FAILURE_LIMIT) this.directDisabled = true;
    }

    /**
     * Read several items without opening a view for each one.
     *
     * Only items that come back complete are returned; anything else is left to
     * the caller's view path.
     */
    private async readProductsDirect(
        targets: Array<{ target: string; slug: string | null; url: string }>,
    ): Promise<Map<string, ProductRecord>> {
        const found = new Map<string, ProductRecord>();
        const page = this.page;
        const readable = targets.filter((entry) => entry.slug);
        if (!page || !readable.length || !this.canReadDirect()) return found;

        const payload = JSON.stringify(Object.fromEntries(this.templates.entries()));

        for (let index = 0; index < readable.length; index += DIRECT_BATCH_SIZE) {
            const chunk = readable.slice(index, index + DIRECT_BATCH_SIZE);
            const slugs = chunk.map((entry) => entry.slug as string);
            const script = buildDirectReadScript(payload, JSON.stringify(slugs));

            type DirectResult = { product: Record<string, unknown> | null; market: Record<string, unknown> | null };
            const responses = (await page.evaluate(script).catch(() => null)) as Record<string, DirectResult> | null;
            if (!responses) break;

            for (const entry of chunk) {
                const got = responses[entry.slug as string];
                // A record without its market half cannot carry pricing, so it
                // is not treated as a complete read.
                if (!got?.product || !got.market) continue;
                found.set(entry.target, { product: got.product, market: got.market, listings: [], url: entry.url });
            }
            this.noteDirectOutcome(chunk.some((entry) => found.has(entry.target)));
        }

        return found;
    }

    /** Read one item by opening its view — the original, always-available path. */
    private async readProductViaView(url: string, slug: string | null): Promise<ProductRecord | null> {
        await this.openProductView(url);
        await this.waitForProductPayload(slug);
        const record = await this.readProduct(slug, url);
        if (record) return record;

        // One retry: re-enter the product view from a clean session.
        await this.resetSession();
        await this.openProductView(url);
        await this.waitForProductPayload(slug, 15_000);
        return this.readProduct(slug, url);
    }

    /** Read the structured catalog record for one product. */
    async getProductDetails(identifier: string): Promise<ProductRecord | null> {
        const { target, slug, url } = this.resolveTarget(identifier);

        if (this.canReadDirect()) {
            const direct = await this.readProductsDirect([{ target, slug, url }]);
            const record = direct.get(target);
            if (record) return record;
        }

        return this.readProductViaView(url, slug);
    }

    /**
     * Read full records for several items.
     *
     * The first item on a fresh session is read by opening its view, which also
     * teaches the session how the remaining items can be read directly and in
     * parallel. Anything that cannot be read directly falls back to its own
     * view, so the result is the same set of records either way.
     */
    async getProductDetailsBatch(identifiers: string[]): Promise<Map<string, ProductRecord>> {
        const results = new Map<string, ProductRecord>();
        const pending: string[] = [];
        const seen = new Set<string>();
        for (const identifier of identifiers) {
            if (!identifier || seen.has(identifier)) continue;
            seen.add(identifier);
            pending.push(identifier);
        }
        if (!pending.length) return results;

        // Teach the session first, using an item whose value is kept either way.
        if (!this.canReadDirect()) {
            const primer = pending.shift() as string;
            const { slug, url } = this.resolveTarget(primer);
            const learned = await this.readProductViaView(url, slug);
            if (learned) results.set(primer, learned);
        }

        if (this.canReadDirect()) {
            const direct = await this.readProductsDirect(pending.map((identifier) => this.resolveTarget(identifier)));
            for (const [target, record] of direct) results.set(target, record);
        }

        // Whatever is left is read the original way, one item at a time.
        for (const identifier of pending) {
            if (results.has(identifier)) continue;
            const { slug, url } = this.resolveTarget(identifier);
            const record = await this.readProductViaView(url, slug);
            if (record) results.set(identifier, record);
        }

        return results;
    }

    /** Assemble one product record from whatever the session produced, with a rendered fallback. */
    private async readProduct(slug: string | null, url: string): Promise<ProductRecord | null> {
        const page = this.page;
        let product = this.productPayloadFor(slug);
        const market = this.marketPayloadFor(slug);

        // Fall back to the view's own hydration payload.
        if (!product && page) {
            const nextData = await page
                .evaluate(() => {
                    const data = (window as unknown as { __NEXT_DATA__?: Record<string, unknown> }).__NEXT_DATA__;
                    return data ?? null;
                })
                .catch(() => null);
            const dehydrated = (nextData?.props as Record<string, unknown> | undefined)?.pageProps as
                | Record<string, unknown>
                | undefined;
            product = (dehydrated?.product ?? dehydrated?.initialProduct) as Record<string, unknown> | undefined;
        }

        // Reading the rendered document is only needed when the structured
        // product record is missing something we still want.
        let fallback: Record<string, unknown> | null = null;
        if ((!product || !market) && page) {
            const html = (await page.content().catch(() => '')) ?? '';
            fallback = parseProductFromHtml(html, url);
        }
        if (!product && !market && !fallback) return null;

        const listingRows = arr(((this.captured.get('GetProductListings')?.data as Record<string, unknown> | undefined)
            ?.product as Record<string, unknown> | undefined)?.listings)
            .map(obj)
            .map((listing) => obj(listing?.results))
            .flatMap((results) => arr(results?.edges))
            .map(obj)
            .map((edge) => obj(edge?.node))
            .filter((node): node is Record<string, unknown> => !!node);

        return {
            product: { ...(fallback ?? {}), ...(product ?? {}) },
            market: market ?? null,
            listings: listingRows,
            url,
        };
    }

    private productPayload(operation: string): Record<string, unknown> | undefined {
        return (this.captured.get(operation)?.data as Record<string, unknown> | undefined)?.product as
            | Record<string, unknown>
            | undefined;
    }

    /** The product payload for the item currently requested. */
    private productPayloadFor(slug: string | null): Record<string, unknown> | undefined {
        for (const operation of ['GetProduct', 'GetProductClientOnly']) {
            const entry = this.productPayload(operation);
            if (!entry) continue;
            if (!slug || !entry.urlKey || entry.urlKey === slug) return entry;
        }
        return undefined;
    }

    /** The market record carried by one of the product views. */
    private marketRecordFor(slug: string | null, operation: string): Record<string, unknown> | null {
        const entry = this.productPayload(operation);
        if (!entry) return null;
        if (slug && entry.urlKey && entry.urlKey !== slug) return null;
        return (entry.market as Record<string, unknown> | undefined) ?? null;
    }

    /**
     * The market record for the item currently requested. Two product views
     * carry one; the richer of the two wins, and the other is the fallback for
     * products where only the lighter one arrives.
     */
    private marketPayloadFor(slug: string | null): Record<string, unknown> | null {
        return this.marketRecordFor(slug, 'GetMarketData') ?? this.marketRecordFor(slug, 'GetProductListings');
    }

    /**
     * Wait for the requested product's own catalog record and its market
     * record. A short grace window keeps a slow market record from stalling
     * the run once the product record has already arrived.
     */
    private async waitForProductPayload(slug: string | null, timeoutMs = 15_000): Promise<void> {
        const page = this.page;
        if (!page) return;
        const deadline = Date.now() + timeoutMs;
        let lighterSourceSince = 0;

        while (Date.now() < deadline) {
            const productReady = !!this.productPayloadFor(slug);
            if (productReady && this.marketRecordFor(slug, 'GetMarketData')) return;
            // The lighter market record arrived: give the richer one a short
            // grace, then accept what we have rather than stalling the run.
            if (productReady && this.marketRecordFor(slug, 'GetProductListings')) {
                if (!lighterSourceSince) lighterSourceSince = Date.now();
                if (Date.now() - lighterSourceSince > 3000) return;
            }
            await page.waitForTimeout(300);
        }
    }

    /** Brand page read used for the profile feature. */
    async getSellerProfile(brand: string): Promise<Record<string, unknown> | null> {
        const slug = brand.trim().toLowerCase().replace(/\s+/g, '-');
        const tiles = await this.readListingTiles(`${BASE}/brands/${encodeURIComponent(slug)}`, 40);
        const page = this.page;
        if (!page) return null;
        if (!tiles.length) return null;
        const html = await page.content().catch(() => '');
        const $ = cheerio.load(html);
        const heading = $('h1').first().text().trim() || brand;
        const brandMeta = this.captured.get('Browse') ?? this.captured.get('getBrand') ?? null;
        return {
            username: brand,
            display_name: heading,
            listing_count: tiles.length,
            product_count: this.extractTotalCount(brandMeta) ?? tiles.length,
            top_categories: [
                ...new Set(tiles.slice(0, 40).map((tile) => tile.title?.split(' ')[0]).filter(Boolean) as string[]),
            ].slice(0, 8),
        };
    }

    private extractTotalCount(payload: Record<string, unknown> | null): number | null {
        if (!payload) return null;
        const data = obj(payload.data);
        if (!data) return null;
        const first = Object.values(data)[0] as Record<string, unknown> | undefined;
        return toNumber(first?.totalCount ?? first?.total);
    }
}

/* ── helpers ───────────────────────────────────────────────── */

function obj(v: unknown): Record<string, unknown> | undefined {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

/* ── Catalog card parsing ──────────────────────────────────── */

const SIZE_RE = /\b(?:US\s?[MW]|EU|UK)\s?\d{1,2}(?:\.\d)?\b/i;
const BADGE_WORDS = ['Xpress Ship', 'Sponsored', 'Below Retail', 'Deals', 'New Season', 'Bestseller'];

function textOf($: cheerio.CheerioAPI, el: AnyNode, selector: string): string | null {
    const value = $(el).find(selector).first().text().trim();
    return value || null;
}

/**
 * In-page card reader.
 *
 * This is sent to the page as source text on purpose: a reader bundled like
 * the rest of the Actor would carry build-tool helpers that do not exist in
 * the page context, and this way the reader behaves identically in local
 * development and in the container. It mirrors {@link parseTiles}.
 */
const READ_TILES_SCRIPT = `(() => {
    const badges = ['Xpress Ship', 'Sponsored', 'Below Retail', 'Deals', 'New Season', 'Bestseller'];
    const sizePattern = /\\b(?:US\\s?[MW]|EU|UK)\\s?\\d{1,2}(?:\\.\\d)?\\b/i;
    const toNumber = (value) => {
        if (!value) return null;
        const parsed = Number.parseFloat(value.replace(/[^0-9.]/g, ''));
        return Number.isFinite(parsed) ? parsed : null;
    };
    const seen = new Map();
    document.querySelectorAll('[data-testid="productTile"]').forEach((element) => {
        const anchor = element.querySelector('a[data-testid="productTile-ProductSwitcherLink"]') || element.querySelector('a[href^="/"]');
        const href = (anchor && anchor.getAttribute('href') || '').split('?')[0];
        const slug = href.replace(/^\\//, '').replace(/\\/$/, '');
        if (!slug || slug.indexOf('/') !== -1) return;
        const ask = element.querySelector('[data-testid="product-tile-lowest-ask-amount"]');
        const incl = element.querySelector('[data-testid="product-tile-processing-fee-incl-line"]');
        const titleElement = element.querySelector('[data-testid="product-tile-title"]');
        const image = element.querySelector('img');
        const cardText = (element.textContent || '').replace(/\\s+/g, ' ').trim();
        const label = (ask && ask.getAttribute('aria-label') || '').match(/^(.*?)\\s*\\$[\\d,]+/);
        const source = (image && image.getAttribute('src') || '').split(' ')[0];
        const sponsored = element.getAttribute('data-sponsored-listing');
        const tile = {
            slug: slug,
            url: 'https://stockx.com/' + slug,
            title: (titleElement && titleElement.textContent || '').trim() || (image && image.getAttribute('alt')) || null,
            ask_price: toNumber(ask && ask.textContent),
            all_in_price: toNumber(incl && incl.textContent),
            image_url: source || null,
            price_label: label ? label[1].trim() : null,
            badges: badges.filter((word) => cardText.toLowerCase().indexOf(word.toLowerCase()) !== -1),
            size: cardText.match(sizePattern) ? cardText.match(sizePattern)[0] : null,
            vertical: element.getAttribute('data-product-vertical') || null,
            sponsored: sponsored == null ? null : sponsored === 'true'
        };
        const existing = seen.get(slug);
        if (!existing || (!existing.ask_price && tile.ask_price)) seen.set(slug, tile);
    });
    return Array.from(seen.values());
})()`;

/**
 * In-page reader for card addresses only. A catalog view keeps showing its
 * previous results for a moment after the address changes, so the addresses
 * are read on their own to tell one set of results from the next.
 */
const READ_SLUGS_SCRIPT = `(() => Array.from(document.querySelectorAll('[data-testid="productTile"] a[href^="/"]'))
    .map((anchor) => (anchor.getAttribute('href') || '').split('?')[0].replace(/^\\//, '').replace(/\\/$/, ''))
    .filter(Boolean))()`;

/** Read the catalog cards from a rendered page. */
export function parseTiles(html: string): ProductTile[] {
    const $ = cheerio.load(html);
    const tiles: ProductTile[] = [];

    $('[data-testid="productTile"]').each(function (this: unknown, _: number, el: AnyNode) {
        const $el = $(el);
        const anchor = $el.find('a[data-testid="productTile-ProductSwitcherLink"]').first();
        const href = (anchor.attr('href') ?? $el.find('a[href^="/"]').first().attr('href') ?? '').split('?')[0];
        const slug = href.replace(/^\//, '').replace(/\/$/, '');
        if (!slug || slug.includes('/')) return;

        const askEl = $el.find('[data-testid="product-tile-lowest-ask-amount"]').first();
        const ariaLabel = askEl.attr('aria-label') ?? '';
        const labelMatch = ariaLabel.match(/^(.*?)\s*\$[\d,]+/);
        const allInText = textOf($, el, '[data-testid="product-tile-processing-fee-incl-line"]');
        const cardText = $el.text().replace(/\s+/g, ' ').trim();
        const image = $el.find('img').first();
        const title = textOf($, el, '[data-testid="product-tile-title"]');
        const sponsored = $el.attr('data-sponsored-listing');

        tiles.push({
            slug,
            url: `${BASE}/${slug}`,
            title: title ?? image.attr('alt') ?? null,
            ask_price: toNumber(askEl.text()),
            all_in_price: toNumber(allInText),
            image_url: (image.attr('src') ?? '').split(' ')[0] || null,
            price_label: labelMatch ? labelMatch[1].trim() : null,
            badges: BADGE_WORDS.filter((word) => cardText.toLowerCase().includes(word.toLowerCase())),
            size: cardText.match(SIZE_RE)?.[0] ?? null,
            vertical: $el.attr('data-product-vertical') ?? null,
            sponsored: sponsored == null ? null : sponsored === 'true',
        });
    });

    // De-duplicate by slug, keeping the richest entry.
    const seen = new Map<string, ProductTile>();
    for (const tile of tiles) {
        const existing = seen.get(tile.slug!);
        if (!existing || (!existing.ask_price && tile.ask_price)) seen.set(tile.slug!, tile);
    }
    return [...seen.values()];
}

/* ── Rendered-product safety-net parsing ───────────────────── */

/** Read product facts straight from the rendered product view. */
function parseProductFromHtml(html: string, url: string): Record<string, unknown> | null {
    const $ = cheerio.load(html);
    const slug = url.split('?')[0].replace(`${BASE}/`, '');
    const hero = $('[data-testid="pdp-hero"]').first().text().replace(/\s+/g, ' ');
    const buySell = $('[data-testid="pdp-hero-buysell"]').first().text().replace(/\s+/g, ' ');
    const body = `${hero} ${buySell}`.trim();
    const titleBlock = $('[data-testid="pdp-hero-title"]').first().text().replace(/\s+/g, ' ').trim();
    const breadcrumbs = $('[data-testid="pdp-hero-utility"]').first().text().replace(/\s+/g, ' ').trim();

    if (!body && !titleBlock) return null;

    const lowestAsk = body.match(/Buy Now for\s*\$([\d,]+(?:\.\d{2})?)/i);
    const allIn = body.match(/\$([\d,]+(?:\.\d{2})?)\s*Includes Marketplace Fee/i);
    const lastSale = body.match(/Last Sale\s*\$([\d,]+(?:\.\d{2})?)/i);
    const soldRecently = body.match(/([\d,]+)\s*Sold in Last/i);
    const highestBid = body.match(/Sell Now for\s*\$([\d,]+(?:\.\d{2})?)/i);

    const description = $('[data-testid="product-description"]').first().text().replace(/\s+/g, ' ').trim();
    const traits: Array<{ name: string; value: string }> = [];
    const traitText = $('[data-testid="product-traits"]').first().text().replace(/\s+/g, ' ').trim();
    if (traitText) traits.push({ name: 'Details', value: traitText });

    const images = new Set<string>();
    $('img[src*="images.stockx.com"], img[src*="listing-images.stockx.com"]').each(function (this: unknown, _: number, el: AnyNode) {
        const src = ($(el).attr('src') ?? '').split(' ')[0];
        if (src) images.add(src);
    });
    const gallery = [...images].slice(0, 40);

    // The breadcrumb tail carries category and brand on a rendered product view.
    const crumbs = breadcrumbs
        .split(/See All|Select a size/)
        .join(' ')
        .split('/')
        .map((part) => part.replace(/[A-Z][a-z]+ \d.*$/, '').trim())
        .filter(Boolean);

    return {
        urlKey: slug,
        title: titleBlock || $('h1').first().text().trim() || null,
        description: description || null,
        primaryCategory: crumbs.length > 1 ? crumbs[crumbs.length - 2] : null,
        brand: crumbs.length ? crumbs[crumbs.length - 1] : null,
        media: { imageUrl: gallery[0] ?? null, gallery },
        traits,
        dom_pricing: {
            lowest_ask: toNumber(lowestAsk?.[1]),
            all_in_price: toNumber(allIn?.[1]),
            last_sale: toNumber(lastSale?.[1]),
            sales_recent: toNumber(soldRecently?.[1]),
            highest_bid: toNumber(highestBid?.[1]),
        },
    };
}
