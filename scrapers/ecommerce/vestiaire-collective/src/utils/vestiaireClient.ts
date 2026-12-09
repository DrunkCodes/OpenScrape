/**
 * Vestiaire Collective collection core — a small shared browser pool renders
 * the marketplace's catalog and profile surfaces and returns clean, typed
 * records ready for the dataset. Raw errors never escape this module:
 * callers see sanitized, user-safe messages only (see safeLog.ts).
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { safeMessage } from './safeLog.js';

const BASE_HOST = 'vestiairecollective.com';

/** Region → site subdomain (currency + language follow the region). */
export const REGION_SUBDOMAIN: Record<string, string> = {
    US: 'us',
    UK: 'uk',
    FR: 'fr',
    DE: 'de',
    IT: 'it',
    ES: 'es',
};

const REGION_CURRENCY: Record<string, string> = {
    US: 'USD',
    UK: 'GBP',
    FR: 'EUR',
    DE: 'EUR',
    IT: 'EUR',
    ES: 'EUR',
};

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const CARD_SELECTOR = 'a[id^="product_id_"]';

const NAV_TIMEOUT_MS = 25_000;
const CARD_WAIT_TIMEOUT_MS = 30_000;
const LD_WAIT_TIMEOUT_MS = 6_000;
/** Longest a worker waits for a free page before giving the task up. */
const ACQUIRE_TIMEOUT_MS = 60_000;
/** How many times one catalog grid is opened (on fresh connections) before
 *  its emptiness is reported back to the caller. */
const CATALOG_ATTEMPTS = 3;

export interface VestiaireClientOptions {
    /** Return a proxy URL for one session id. Platform callers use the SDK's
     *  ProxyConfiguration.newUrl(sessionId); local callers embed their own
     *  session syntax. Each slot gets its own session → its own egress IP. */
    getProxyUrl: (sessionId: string) => Promise<string | undefined>;
    region: string;
    poolSize?: number;
    /** Wall-clock time the run must finish by (null when unknown). Retry
     *  loops stop starting new attempts shortly before it. */
    deadlineAt?: number | null;
    log?: (message: string) => void;
}

export interface SearchCardData {
    id: string | null;
    url: string | null;
    brand: string | null;
    name: string | null;
    size: string | null;
    currentPrice: number | null;
    originalPrice: number | null;
    currency: string | null;
    shipsFrom: string | null;
    imageUrl: string | null;
}

export interface CatalogPage {
    cards: SearchCardData[];
    total: number | null;
    hasNext: boolean;
}

export interface ItemDetailData {
    itemId: string | null;
    url: string;
    title: string | null;
    description: string | null;
    brand: string | null;
    currentPrice: number | null;
    originalPrice: number | null;
    currency: string | null;
    size: string | null;
    condition: string | null;
    color: string | null;
    material: string | null;
    categoryPath: string[];
    images: string[];
    sellerId: string | null;
    sellerName: string | null;
    shipsFrom: string | null;
    isSold: boolean;
    accepted: boolean | null;
}

export interface ProfileData {
    username: string | null;
    displayName: string | null;
    bio: string | null;
    country: string | null;
    followers: number | null;
    following: number | null;
    productsLiked: number | null;
    productsListed: number | null;
    productsSold: number | null;
    usuallyShipsWithin: string | null;
    passRate: number | null;
    badges: string[];
    avatarUrl: string | null;
    isTrusted: boolean | null;
}

interface PageSlot {
    context: BrowserContext;
    page: Page;
    busy: boolean;
    /** Set when the slot rode a throttled/stalled session and should be
     *  rebuilt with a fresh one before its next use. */
    suspect: boolean;
}

function parsePrice(raw: string | null | undefined): number | null {
    if (!raw) return null;
    const cleaned = raw.replace(/[^\d.,]/g, '').replace(/,/g, '');
    if (!cleaned) return null;
    const n = Number.parseFloat(cleaned);
    return Number.isFinite(n) ? n : null;
}

function currencyFromSymbol(text: string, fallback: string): string {
    if (text.includes('£')) return 'GBP';
    if (text.includes('€')) return 'EUR';
    if (text.includes('$')) return 'USD';
    return fallback;
}

/** The full-size picture URL lives next to the resized variants. */
function fullSizeImage(src: string): string {
    return src.replace(/\/images\/resized\/[^/]+\/(produit|profil)\//, '/$1/');
}

/**
 * In-page collector for product cards. Runs inside the browser context and
 * returns plain serializable objects only. Kept fully self-contained (no
 * outer-scope helpers) so it serializes cleanly into the page.
 */
function collectCardsInPage(regionCurrency: string): SearchCardData[] {
    const toNumber = (raw: string | null | undefined): number | null => {
        if (!raw) return null;
        const cleaned = raw.replace(/[^\d.,]/g, '').replace(/,/g, '');
        if (!cleaned) return null;
        const n = Number.parseFloat(cleaned);
        return Number.isFinite(n) ? n : null;
    };
    const toCurrency = (text: string, fallback: string): string => {
        if (text.includes('£')) return 'GBP';
        if (text.includes('€')) return 'EUR';
        if (text.includes('$')) return 'USD';
        return fallback;
    };
    const toFullSize = (src: string): string =>
        src.replace(/\/images\/resized\/[^/]+\/(produit|profil)\//, '/$1/');

    const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[id^="product_id_"]'));
    return anchors.map((a) => {
        const aria = a.getAttribute('aria-label') ?? '';
        const id = (a.id.match(/product_id_(\d+)/) ?? [])[1] ?? null;
        const href = a.getAttribute('href');
        const pick = (cy: string): string | null => {
            const el = a.querySelector(`[data-cy="${cy}"]`);
            return el ? el.textContent?.replace(/\s+/g, ' ').trim() ?? null : null;
        };
        const originalMatch = aria.match(/Original price:\s*([$£€][\d.,]+)/i);
        // Remove the original-price segment first so "Price:" cannot match
        // inside "Original price:"; then take the (current) price label.
        const ariaWithoutOriginal = originalMatch ? aria.replace(originalMatch[0], '') : aria;
        const currentMatch = ariaWithoutOriginal.match(/(?:Current price|Price):\s*([$£€][\d.,]+)/i);
        const shipsMatch = aria.match(/Ships from\s+([A-Za-z\s]+)$/i);
        const img = a.querySelector('img');
        // The srcset list cannot be comma-split safely (the URLs themselves
        // contain commas), so split on whitespace instead; the last candidate
        // is the largest rendered variant. The loading placeholder is never
        // accepted — a card whose picture has not loaded yet is reported
        // without an image rather than with a broken one.
        const isReal = (u: string | null | undefined): boolean =>
            Boolean(u) && /\/produit\//.test(u as string) && !/\/notFound\/placeholder/i.test(u as string);
        const directSrc = img?.getAttribute('src') ?? null;
        const srcsetCandidates = (img?.getAttribute('srcset') ?? '')
            .split(/\s+/)
            .filter((u) => /^https:\/\//.test(u));
        const srcsetBiggest = srcsetCandidates.length
            ? srcsetCandidates[srcsetCandidates.length - 1]
            : null;
        const biggest = [directSrc, srcsetBiggest].find(isReal) ?? null;
        return {
            id,
            url: href ? new URL(href, location.origin).toString() : null,
            brand: pick('productCard__text__brand'),
            name: pick('productCard__text__name'),
            size: pick('productCard__text__size')?.replace(/^Size:\s*/i, '') ?? null,
            currentPrice: toNumber(currentMatch?.[1]),
            originalPrice: toNumber(originalMatch?.[1]),
            currency: toCurrency(aria, regionCurrency),
            shipsFrom: shipsMatch ? shipsMatch[1].trim() : null,
            imageUrl: biggest ? toFullSize(biggest) : null,
        };
    });
}

export class VestiaireClient {
    private readonly getProxyUrl: (sessionId: string) => Promise<string | undefined>;
    private readonly region: string;
    private readonly poolSize: number;
    private readonly log?: (message: string) => void;

    private browser: Browser | null = null;
    private slots: PageSlot[] = [];
    private initPromise: Promise<void> | null = null;
    private readonly deadlineAt: number | null;

    constructor(opts: VestiaireClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.region = (REGION_SUBDOMAIN[opts.region?.toUpperCase?.() ?? ''] ? opts.region.toUpperCase() : 'US');
        this.poolSize = Math.max(2, Math.min(opts.poolSize ?? 6, 8));
        this.deadlineAt = opts.deadlineAt ?? null;
        this.log = opts.log;
    }

    get baseUrl(): string {
        return `https://${REGION_SUBDOMAIN[this.region]}.${BASE_HOST}`;
    }

    get currency(): string {
        return REGION_CURRENCY[this.region] ?? 'USD';
    }

    /** Launch the shared browser and fill the page pool once. */
    async warmUp(): Promise<void> {
        this.initPromise ??= this.doInit();
        return this.initPromise;
    }

    private async doInit(): Promise<void> {
        this.log?.('Preparing catalog workspace…');
        this.browser = await chromium.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
        });
        for (let i = 0; i < this.poolSize; i++) {
            const slot = await this.createSlot();
            if (slot) this.slots.push(slot);
        }
        if (!this.slots.length) throw new Error('Could not establish a browsing session');
        this.log?.('Catalog workspace ready');
    }

    private async createSlot(): Promise<PageSlot | null> {
        const sessionId = `vc_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
        const proxyUrl = await this.getProxyUrl(sessionId).catch(() => undefined);
        try {
            const context = await this.browser!.newContext({
                locale: 'en-US',
                viewport: { width: 1366, height: 900 },
                userAgent: USER_AGENT,
                ...(proxyUrl ? this.toDescriptor(proxyUrl) : {}),
            });
            const page = await context.newPage();
            page.setDefaultTimeout(NAV_TIMEOUT_MS);
            // Dev-tooling shims a name-preserving helper into bundled functions;
            // define it here so serialized in-page collectors resolve it.
            await page.addInitScript(() => {
                (window as unknown as Record<string, unknown>).__name = (f: unknown) => f;
            });
            let slotClosed = false;
            context.on('close', () => { slotClosed = true; });
            // Split routing: marketplace documents ride the residential proxy,
            // while shared media/asset hosts are fetched on the direct connection.
            // Serving everything through one path makes the storefront's app
            // chunks unreadable to the browser (the page never hydrates).
            if (proxyUrl) {
                await page.route('**/*', async (route) => {
                    let host: string;
                    try {
                        host = new URL(route.request().url()).hostname;
                    } catch {
                        return route.abort();
                    }
                    const isMarketplace = host === BASE_HOST || host.endsWith(`.${BASE_HOST}`);
                    const isAssetHost = /^(assets|images)\./.test(host);
                    if (isMarketplace && !isAssetHost) return route.continue();
                    try {
                        const resp = await route.fetch();
                        // The context may be closing while the fetch is in flight —
                        // in that case the response is already disposed and any
                        // further route interaction would throw.
                        if (slotClosed) return route.abort().catch(() => undefined);
                        // `return await` (not a bare `return`) so a disposed-route
                        // rejection during teardown lands in the catch below
                        // instead of escaping as an unhandled rejection.
                        return await route.fulfill({ response: resp });
                    } catch {
                        return route.abort().catch(() => undefined);
                    }
                });
            }
            return { context, page, busy: false, suspect: false };
        } catch {
            // Session setup can fail transiently (connection churn); the pool
            // simply starts one slot smaller instead of crashing the run.
            return null;
        }
    }

    /** Split an inline-auth proxy URL into Playwright's descriptor shape.
     *  Session ids are already embedded by the caller — nothing mutated here. */
    private toDescriptor(proxyUrl: string): { proxy: { server: string; username?: string; password?: string } } {
        try {
            const u = new URL(proxyUrl);
            return {
                proxy: {
                    server: `${u.protocol}//${u.host}`,
                    ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
                    ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
                },
            };
        } catch {
            return { proxy: { server: proxyUrl } };
        }
    }

    /** Borrow a free page slot (or wait for one). The wait is bounded — and
     *  never outlives the run's own deadline — so one wedged task fails on its
     *  own instead of hanging the whole run behind it. */
    private async acquire(): Promise<PageSlot> {
        await this.warmUp();
        const giveUpAt = Math.min(Date.now() + ACQUIRE_TIMEOUT_MS, this.deadlineAt ?? Number.POSITIVE_INFINITY);
        // Simple polling semaphore — plenty for pool sizes of 2–8.
        for (;;) {
            const slot = this.slots.find((s) => !s.busy);
            if (slot) {
                // Claim first, then heal — nobody else can take the slot
                // while a suspect swap is in flight.
                slot.busy = true;
                if (slot.suspect && !(await this.healSlot(slot))) {
                    slot.busy = false;
                    await new Promise((r) => setTimeout(r, 500));
                    continue;
                }
                return slot;
            }
            if (Date.now() >= giveUpAt) {
                // Static, user-safe wording only — raw browser errors never
                // reach a caller or the run log.
                throw new Error('no browsing session became available in time');
            }
            await new Promise((r) => setTimeout(r, 120));
        }
    }

    private release(slot: PageSlot): void {
        slot.busy = false;
    }

    /** Dismiss the privacy banner when it appears; ignore if absent. */
    private async dismissBanners(page: Page): Promise<void> {
        try {
            const button = page.locator('button:has-text("Continue without accepting"), button:has-text("Accept")').first();
            await button.click({ timeout: 2500 });
        } catch {
            /* no banner this time */
        }
    }

    /** True when the marketplace is throttling this connection (per-IP limit). */
    private async isThrottledPage(page: Page): Promise<boolean> {
        try {
            const head = await page.evaluate(() => document.body?.innerText.slice(0, 2000) ?? '');
            return /Error 1015|rate limit|Just a moment|Access denied|Attention Required/i.test(head);
        } catch {
            return false;
        }
    }

    private async goto(page: Page, url: string): Promise<boolean> {
        try {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS, referer: `${this.baseUrl}/` });
            await this.dismissBanners(page);
        } catch {
            return false;
        }
        return !(await this.isThrottledPage(page));
    }

    /** Rebuild one pool slot in place with a fresh connection session.
     *  The caller owns the busy flag — this never touches it (workers heal
     *  slots they already hold; acquire() claims a slot before healing it).
     *  Returns false when the rebuild itself failed (slot stays suspect). */
    private async healSlot(slot: PageSlot): Promise<boolean> {
        const fresh = await this.createSlot();
        if (!fresh) {
            slot.suspect = true;
            return false;
        }
        slot.suspect = false;
        const stale = slot.context;
        slot.context = fresh.context;
        slot.page = fresh.page;
        await stale.close().catch(() => undefined);
        return true;
    }

    /** Nudge the storefront's lazy image loader so product cards carry their
     *  real picture URLs instead of the loading placeholder. ONE in-page
     *  scroll sweep (hard-bounded to ~2.4s inside the browser — no per-card
     *  round-trips, so a sluggish page can never stall the worker), then a
     *  wait until every card's src/srcset attribute carries a real picture. */
    private async forceCardImages(page: Page): Promise<void> {
        try {
            // Hard bound: even a wedged page can never hold the worker
            // longer than 5s (evaluate itself has no timeout of its own).
            await Promise.race([
                page.evaluate(
                    () =>
                        new Promise<void>((resolve) => {
                            let step = 0;
                            const timer = setInterval(() => {
                                window.scrollBy(0, 600);
                                if (++step >= 12) {
                                    clearInterval(timer);
                                    window.scrollTo(0, 0);
                                    resolve();
                                }
                            }, 200);
                        }),
                ),
                new Promise<void>((r) => setTimeout(r, 5_000)),
            ]);
            await page
                .waitForFunction(() => {
                    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('a[id^="product_id_"] img'));
                    return imgs.length > 0
                        && imgs.every((i) => {
                            const src = i.getAttribute('src') ?? '';
                            const set = i.getAttribute('srcset') ?? '';
                            return /\/produit\//.test(src) || /\/produit\//.test(set);
                        });
                }, undefined, { timeout: 8_000 })
                .catch(() => undefined);
        } catch {
            /* best effort — the collector filters leftovers per card */
        }
    }

    private async waitForCards(page: Page): Promise<number> {
        try {
            await page.waitForSelector(CARD_SELECTOR, { timeout: CARD_WAIT_TIMEOUT_MS });
        } catch {
            /* zero-result or timeout — the collector reports the empty set */
        }
        return page.locator(CARD_SELECTOR).count();
    }

    /** Navigate to a catalog surface, wait for the grid, and — when the page
     *  opened but never rendered cards — rebuild the slot on a fresh session
     *  and try once more.
     *
     *  An empty grid is NEVER handed back as a final answer: a stalled session
     *  can render a "0 items" shell that is indistinguishable from a genuinely
     *  empty search, so an empty grid stays flagged retryable and the caller
     *  rotates connections and asks once more before reporting no results. */
    private async openCatalogPage(
        slot: PageSlot,
        url: string,
    ): Promise<{ page: Page; count: number; total: number | null; throttled: boolean }> {
        let page = slot.page;
        let count = 0;
        let total: number | null = null;
        for (let attempt = 1; attempt <= CATALOG_ATTEMPTS; attempt++) {
            if (attempt > 1) {
                // The previous connection either was rate-limited or never
                // rendered the grid — ride a brand-new one, with a short
                // breathing space so the marketplace's limiter can reset.
                if (!(await this.healSlot(slot))) break;
                page = slot.page;
                await new Promise((r) => setTimeout(r, 900 * (attempt - 1)));
            }
            if (!(await this.goto(page, url))) continue;
            count = await this.waitForCards(page);
            total = await this.readTotal(page);
            if (count > 0) break;
        }
        return { page, count, total, throttled: count === 0 };
    }

    private readTotal(page: Page): Promise<number | null> {
        return page
            .evaluate(() => {
                const m = document.body.innerText.match(/-\s*([\d,]+)\s+items?/);
                return m ? Number(m[1].replace(/,/g, '')) : null;
            })
            .catch(() => null);
    }

    private async readCards(page: Page): Promise<SearchCardData[]> {
        return page.evaluate(collectCardsInPage, this.currency);
    }

    /** Read the grid's product cards, re-nudging the lazy loader when most
     *  pictures have not swapped in yet (cheap insurance for slow sessions). */
    private async readCardsWithImages(page: Page): Promise<SearchCardData[]> {
        let batch = (await this.readCards(page)).filter((c) => c.id && c.url);
        const withImage = batch.filter((c) => c.imageUrl).length;
        if (batch.length >= 3 && withImage < batch.length / 2) {
            await this.forceCardImages(page);
            batch = (await this.readCards(page)).filter((c) => c.id && c.url);
        }
        return batch;
    }

    private async hasNextPage(page: Page): Promise<boolean> {
        return page
            .evaluate(() => {
                const buttons = Array.from(document.querySelectorAll('button'));
                const next = buttons.find((b) => (b.textContent ?? '').trim() === 'Next');
                return Boolean(next && !next.hasAttribute('disabled'));
            })
            .catch(() => false);
    }

    /** Advance the grid to its next page by activating the pagination control. */
    private async clickNext(page: Page): Promise<boolean> {
        try {
            const next = page.locator('button', { hasText: /^Next$/ }).first();
            if (!(await next.isEnabled())) return false;
            const before = await page.locator(CARD_SELECTOR).first().getAttribute('id').catch(() => null);
            await next.click();
            // Wait until the first card id changes (new page rendered)
            for (let i = 0; i < 30; i++) {
                await page.waitForTimeout(500);
                const after = await page.locator(CARD_SELECTOR).first().getAttribute('id').catch(() => null);
                if (after && after !== before) return true;
            }
            return false;
        } catch {
            return false;
        }
    }

    /** Keyword search over the catalog grid, one rendered page at a time. */
    async search(
        keyword: string,
        options: { sortBy?: string; maxResults: number },
        onPage?: (page: Page) => Promise<void>,
    ): Promise<{ cards: SearchCardData[]; total: number | null; throttled?: boolean }> {
        let slot: PageSlot | null = null;
        try {
            slot = await this.acquire();
            const params = new URLSearchParams({ q: keyword });
            if (options.sortBy && options.sortBy !== 'relevance') params.set('sortBy', options.sortBy);
            const url = `${this.baseUrl}/search/?${params.toString()}`;

            const opened = await this.openCatalogPage(slot, url);
            const { page } = opened;
            if (opened.count === 0) return { cards: [], total: opened.total, throttled: opened.throttled };
            const total = opened.total;

            const cards: SearchCardData[] = [];
            // The grid renders promotional rows between product rows; filter those
            // out by keeping only anchors carrying a numeric product id.
            for (;;) {
                const batch = await this.readCardsWithImages(page);
                for (const card of batch) {
                    if (cards.length >= options.maxResults) break;
                    if (!cards.some((c) => c.id === card.id)) cards.push(card);
                    if (onPage) await onPage(page);
                }
                if (cards.length >= options.maxResults) break;
                if (!(await this.hasNextPage(page))) break;
                if (!(await this.clickNext(page))) break;
            }
            return { cards: cards.slice(0, options.maxResults), total };
        } catch (error) {
            this.log?.(`Temporary issue while searching "${keyword}" — ${safeMessage(error)}`);
            return { cards: [], total: null, throttled: true };
        } finally {
            if (slot) this.release(slot);
        }
    }

    /** Any catalog page (search URL, category, brand feed) by URL. */
    async catalog(url: string, maxResults: number): Promise<{ cards: SearchCardData[]; total: number | null; throttled?: boolean }> {
        let slot: PageSlot | null = null;
        try {
            slot = await this.acquire();
            const opened = await this.openCatalogPage(slot, url);
            const { page } = opened;
            if (opened.count === 0) return { cards: [], total: opened.total, throttled: opened.throttled };
            const total = opened.total;

            const cards: SearchCardData[] = [];
            for (;;) {
                const batch = await this.readCardsWithImages(page);
                for (const card of batch) {
                    if (cards.length >= maxResults) break;
                    if (!cards.some((c) => c.id === card.id)) cards.push(card);
                }
                if (cards.length >= maxResults) break;
                if (!(await this.hasNextPage(page))) break;
                if (!(await this.clickNext(page))) break;
            }
            return { cards: cards.slice(0, maxResults), total };
        } catch (error) {
            this.log?.(`Temporary issue while reading that catalog page — ${safeMessage(error)}`);
            return { cards: [], total: null, throttled: true };
        } finally {
            if (slot) this.release(slot);
        }
    }

    /** Active inventory pages of one seller profile (items-for-sale tab). */
    async memberInventory(identity: string, maxResults: number): Promise<{ cards: SearchCardData[]; total: number | null; throttled?: boolean }> {
        let slot: PageSlot | null = null;
        try {
            slot = await this.acquire();
            const url = `${this.baseUrl}/profile/${encodeURIComponent(identity)}/?tab=items-for-sale`;
            const opened = await this.openCatalogPage(slot, url);
            const { page } = opened;
            if (opened.count === 0) return { cards: [], total: opened.total, throttled: opened.throttled };
            const total = opened.total;

            const cards: SearchCardData[] = [];
            for (;;) {
                const batch = await this.readCardsWithImages(page);
                for (const card of batch) {
                    if (cards.length >= maxResults) break;
                    if (!cards.some((c) => c.id === card.id)) cards.push(card);
                }
                if (cards.length >= maxResults) break;
                if (!(await this.hasNextPage(page))) break;
                if (!(await this.clickNext(page))) break;
            }
            return { cards: cards.slice(0, maxResults), total };
        } catch (error) {
            this.log?.(`Temporary issue while reading seller inventory — ${safeMessage(error)}`);
            return { cards: [], total: null, throttled: true };
        } finally {
            if (slot) this.release(slot);
        }
    }

    /** Seller profile statistics from the profile page's rendered summary. */
    async profile(identity: string, depth = 0): Promise<ProfileData | null> {
        const result = await this.withRetries(async (page) => {
            const url = `${this.baseUrl}/profile/${encodeURIComponent(identity)}/`;
            // Navigation failure throws so the retry rides a rebuilt session.
            if (!(await this.goto(page, url))) throw new Error('profile navigation failed');
            // Give the profile header a moment to render
            await page.waitForTimeout(3_000);
            return page.evaluate((who) => {
                const t = document.body.innerText;
                if (/You are being rate limited|Error 1015/i.test(t.slice(0, 2000))) {
                    return { rateLimited: true } as any;
                }
                const pick = (re: RegExp): string | null => t.match(re)?.[1]?.trim() ?? null;
                const num = (re: RegExp): number | null => {
                    const raw = pick(re);
                    if (raw == null) return null;
                    const n = Number.parseInt(raw.replace(/,/g, ''), 10);
                    return Number.isFinite(n) ? n : null;
                };
                const displayName = pick(/^([A-Za-z][A-Za-z '\-]{1,30})\s*@/) ?? null;
                // Bio = the seller-mood line right before the follower count.
                const bioMatch = t.match(/\n([^\n]{5,160})\n\d+\s+Followers/);
                const avatarImg = document.querySelector('img[src*="profil"]') as HTMLImageElement | null;
                return {
                    username: pick(/@([A-Za-z0-9_.-]{2,30})(?:\s|$)/) ?? who,
                    displayName,
                    bio: bioMatch ? bioMatch[1].replace(/\s+/g, ' ').trim() : null,
                    country: pick(/(?:Trusted Seller|Seller)\s+([A-Z][A-Za-z]{2,20})/) ?? pick(/\b(Poland|France|Italy|Spain|Germany|United Kingdom|United States|Belgium|Netherlands|Portugal)\b/),
                    followers: num(/(\d+)\s+Followers/),
                    following: num(/(\d+)\s+Following/),
                    productsLiked: null,
                    productsListed: num(/(\d+)\s+items? for sale/),
                    productsSold: num(/(\d+)\s+sold/),
                    usuallyShipsWithin: pick(/Usually ships in ([\w\s-]+?)(?:\s{2,}|\n|$)/),
                    passRate: null,
                    badges: /Trusted Seller/.test(t) ? ['Trusted Seller'] : [],
                    avatarUrl: avatarImg ? avatarImg.src : null,
                    isTrusted: /Trusted Seller/.test(t) ? true : null,
                } as ProfileData & { rateLimited?: boolean };
            }, identity);
        });
        if (result && typeof result === 'object' && (result as Record<string, unknown>).rateLimited === true && depth < 2) {
            this.log?.('Connection throttled — rotating to a fresh route…');
            await this.refreshSessions();
            return this.profile(identity, depth + 1);
        }
        return result;
    }

    /** Rotate every pool slot onto a fresh connection session (used when the
     *  marketplace's per-address throttling bites a whole keyword). */
    async refreshSessions(): Promise<void> {
        // Rotate ONLY idle slots; in-use slots are flagged suspect instead so
        // they are rebuilt at their next handout. Never tear down a context a
        // worker is still riding — that is what produced "Target page, context
        // or browser has been closed" on mid-run refreshes.
        for (const slot of this.slots) {
            if (slot.busy) {
                slot.suspect = true;
                continue;
            }
            // Hold the busy flag across the swap so no worker can claim the
            // slot between the idle check and the context exchange.
            slot.busy = true;
            const fresh = await this.createSlot();
            if (fresh) {
                const stale = slot.context;
                slot.context = fresh.context;
                slot.page = fresh.page;
                slot.suspect = false;
                await stale.close().catch(() => undefined);
            }
            slot.busy = false;
        }
    }

    /** True when the run's remaining budget can still cover one more
     *  attempt (navigation + read + margin) without blowing the deadline. */
    private hasBudget(): boolean {
        return this.deadlineAt == null || Date.now() < this.deadlineAt - 45_000;
    }

    /** Run one task on a free page with light retry; throws sanitized errors. */
    private async withRetries<T>(fn: (page: Page) => Promise<T>): Promise<T> {
        await this.warmUp();
        let lastError: unknown;
        for (let attempt = 1; attempt <= 3; attempt++) {
            if (!this.hasBudget()) break;
            let slot: PageSlot;
            try {
                slot = await this.acquire();
            } catch (error) {
                // No page came free in time: treat it as a failed attempt and
                // back off, so this task ends on its own instead of hanging.
                lastError = error;
                await new Promise((r) => setTimeout(r, 1200 * attempt));
                continue;
            }
            try {
                const out = await fn(slot.page);
                this.release(slot);
                return out;
            } catch (error) {
                // Flag for rebuild — acquire() heals suspect slots atomically
                // (claim → swap → hand out), so a freed slot is never caught
                // mid-swap by another worker.
                slot.suspect = true;
                this.release(slot);
                lastError = error;
                await new Promise((r) => setTimeout(r, 1200 * attempt));
            }
        }
        throw lastError;
    }

    /** Full listing record from a product page (URL or numeric id). */
    async itemDetail(idOrUrl: string): Promise<ItemDetailData | null> {
        const result = await this.withRetries(async (page) => {
            // Numeric IDs use the canonical slugless URL; the marketplace redirects.
            const target = /^https?:\/\//i.test(idOrUrl)
                ? idOrUrl
                : `${this.baseUrl}/${encodeURIComponent(idOrUrl)}.shtml`;
            // Navigation failure throws so the caller's retry lands on a
            // freshly rebuilt session instead of a dead one.
            if (!(await this.goto(page, target))) throw new Error('listing navigation failed');
            try {
                // The structured-data block ships with the document — a long
                // wait here only burns the run's budget.
                await page.waitForSelector('script[type="application/ld+json"]', { timeout: LD_WAIT_TIMEOUT_MS, state: 'attached' });
            } catch {
                // Retryable: the next attempt rides a freshly rebuilt session.
                throw new Error('listing data did not load');
            }
            return page.evaluate(() => {
                const lds = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
                let product: Record<string, any> | null = null;
                let breadcrumbs: string[] = [];
                for (const el of lds) {
                    try {
                        const j = JSON.parse(el.textContent ?? '');
                        const list = Array.isArray(j) ? j : [j];
                        for (const node of list) {
                            if (node?.['@type'] === 'Product') product = node;
                            if (node?.['@type'] === 'BreadcrumbList') {
                                breadcrumbs = (node.itemListElement ?? [])
                                    .map((x: Record<string, any>) => x?.item?.name ?? x?.name ?? '')
                                    .filter(Boolean);
                            }
                        }
                    } catch {
                        /* skip malformed block */
                    }
                }
                if (!product) return null;
                const offers = product.offers ?? {};
                const brandName =
                    typeof product.brand === 'string'
                        ? product.brand
                        : (product.brand?.name as string | undefined) ?? null;
                const desc = typeof product.description === 'string' ? product.description : null;
                const imgs = Array.from(document.querySelectorAll('img[src*="produit"]'))
                    .map((i) => (i as HTMLImageElement).src)
                    .filter((s) => s.includes('/produit/') && !/\/notFound\/placeholder/i.test(s))
                    .map((s) => s.replace(/\/images\/resized\/[^/]+\/produit\//, '/produit/'));
                const text = document.body.innerText;
                const sellerLink = document.querySelector('a[href^="/profile/"]') as HTMLAnchorElement | null;
                const sellerId = sellerLink ? (sellerLink.getAttribute('href') ?? '').match(/\/profile\/(\d+)/)?.[1] ?? null : null;
                // Seller display name sits right before the authentication blurb.
                const sellerName = text.match(/([A-Za-z][A-Za-z0-9_]{2,24})\s*(?:More info\s*)?Authentication/i)?.[1] ?? null;
                const cond = text.match(/([A-Za-z]+)\s+condition/i)?.[1] ?? null;
                // Ships-from: the country named after the seller line ("Poland, from the seller Andrii").
                const shipsFrom = text.match(/,\s*from the seller/i)
                    ? (text.match(/\b(Poland|France|Italy|Spain|Germany|United Kingdom|United States|Belgium|Netherlands|Portugal)\b/)?.[1] ?? null)
                    : (text.match(/Ships? from[:\s]+([A-Za-z\s]+?)\s*(?:More|Authenticity|$)/i)?.[1] ?? null);
                const detailsBlock = text.slice(text.indexOf('DESCRIPTION'));
                const material = detailsBlock.match(/(Cotton|Leather|Denim|Wool|Silk|Velvet|Polyester|Canvas|Suede|Cashmere|Linen)/i)?.[1] ?? null;
                return {
                    itemId: product.sku ?? product.productID ?? null,
                    url: location.href,
                    title: (product.name as string) ?? document.title.split('|')[0]?.trim() ?? null,
                    description: desc,
                    brand: brandName,
                    currentPrice: offers.price != null ? Number(offers.price) : null,
                    originalPrice: null,
                    currency: offers.priceCurrency ?? null,
                    size: text.match(/Size[:\s]+([A-Za-z0-9.\- ]+?)\s*(?:Sizing|International|$)/)?.[1]?.trim() ?? null,
                    condition: cond,
                    color: null,
                    material,
                    categoryPath: breadcrumbs,
                    images: [...new Set(imgs)],
                    sellerId,
                    sellerName,
                    shipsFrom,
                    isSold: /InStock/i.test(String(offers.availability ?? '')) ? false : /SoldOut/i.test(String(offers.availability ?? '')) ? true : false,
                    accepted: /Make an Offer/i.test(text) ? true : null,
                } as ItemDetailData;
            });
        });
        return result;
    }

    async close(): Promise<void> {
        for (const slot of this.slots) {
            await slot.context.close().catch(() => undefined);
        }
        this.slots = [];
        await this.browser?.close().catch(() => undefined);
        this.browser = null;
    }
}
