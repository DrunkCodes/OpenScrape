/**
 * Vinted collection core — fast per-item collection with session reuse,
 * layered fallbacks, and structured catalog intelligence. Never logs raw
 * errors or targets: callers present sanitized, user-facing messages only.
 *
 * Nothing in this file should be described in README / schemas / logs.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';

function s(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export interface MarketConfig {
    domain: string;
    currency: string;
    language: string;
}

/** Supported Vinted markets → public storefront domain. */
export const MARKETS: Record<string, MarketConfig> = {
    US: { domain: 'www.vinted.com', currency: 'USD', language: 'en-US,en;q=0.9' },
    UK: { domain: 'www.vinted.co.uk', currency: 'GBP', language: 'en-GB,en;q=0.9' },
    IE: { domain: 'www.vinted.ie', currency: 'EUR', language: 'en-IE,en;q=0.9' },
    FR: { domain: 'www.vinted.fr', currency: 'EUR', language: 'fr-FR,fr;q=0.9,en;q=0.8' },
    DE: { domain: 'www.vinted.de', currency: 'EUR', language: 'de-DE,de;q=0.9,en;q=0.8' },
    ES: { domain: 'www.vinted.es', currency: 'EUR', language: 'es-ES,es;q=0.9,en;q=0.8' },
    IT: { domain: 'www.vinted.it', currency: 'EUR', language: 'it-IT,it;q=0.9,en;q=0.8' },
    NL: { domain: 'www.vinted.nl', currency: 'EUR', language: 'nl-NL,nl;q=0.9,en;q=0.8' },
    BE: { domain: 'www.vinted.be', currency: 'EUR', language: 'nl-BE,nl;q=0.9,en;q=0.8' },
    AT: { domain: 'www.vinted.at', currency: 'EUR', language: 'de-AT,de;q=0.9,en;q=0.8' },
    PT: { domain: 'www.vinted.pt', currency: 'EUR', language: 'pt-PT,pt;q=0.9,en;q=0.8' },
    PL: { domain: 'www.vinted.pl', currency: 'PLN', language: 'pl-PL,pl;q=0.9,en;q=0.8' },
    LT: { domain: 'www.vinted.lt', currency: 'EUR', language: 'lt-LT,lt;q=0.9,en;q=0.8' },
    SE: { domain: 'www.vinted.se', currency: 'SEK', language: 'sv-SE,sv;q=0.9,en;q=0.8' },
    CZ: { domain: 'www.vinted.cz', currency: 'CZK', language: 'cs-CZ,cs;q=0.9,en;q=0.8' },
    HU: { domain: 'www.vinted.hu', currency: 'HUF', language: 'hu-HU,hu;q=0.9,en;q=0.8' },
    SK: { domain: 'www.vinted.sk', currency: 'EUR', language: 'sk-SK,sk;q=0.9,en;q=0.8' },
    RO: { domain: 'www.vinted.ro', currency: 'RON', language: 'ro-RO,ro;q=0.9,en;q=0.8' },
    DK: { domain: 'www.vinted.dk', currency: 'DKK', language: 'da-DK,da;q=0.9,en;q=0.8' },
    FI: { domain: 'www.vinted.fi', currency: 'EUR', language: 'fi-FI,fi;q=0.9,en;q=0.8' },
    GR: { domain: 'www.vinted.gr', currency: 'EUR', language: 'el-GR,el;q=0.9,en;q=0.8' },
};

export function resolveMarket(country?: string): MarketConfig {
    const key = (country ?? 'US').toString().trim().toUpperCase();
    return MARKETS[key] ?? MARKETS.US;
}

/** Market country code used for residential routing (UK → GB handled by caller). */
export function marketBase(country?: string): string {
    return `https://${resolveMarket(country).domain}`;
}

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

const DEFAULT_PAGE_SIZE = 20;

export interface VintedClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
    country?: string;
    maxRetries?: number;
}

export interface VintedCard {
    id: string | null;
    url: string | null;
    title: string | null;
    brand: string | null;
    condition: string | null;
    size: string | null;
    price: number | null;
    totalPrice: number | null;
    currency: string | null;
    imageUrl: string | null;
    likesCount: number | null;
    promoted: boolean;
    position: number;
}

export interface SearchResult {
    cards: VintedCard[];
    /** True when a subsequent page is expected to hold more results. */
    hasMore: boolean;
}

export interface WardrobeResult {
    items: Record<string, unknown>[];
    page: number;
    totalPages: number;
    totalEntries: number;
    hasMore: boolean;
}

interface FetchOptions {
    json?: boolean;
    referer?: string;
    /** Skip the shared session (used when a warm session gets challenged). */
    stateless?: boolean;
}

function parseSetCookies(raw: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const cookie of raw) {
        const first = cookie.split(';')[0]?.trim() ?? '';
        const eq = first.indexOf('=');
        if (eq > 0) out[first.slice(0, eq)] = first.slice(eq + 1);
    }
    return out;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Money → number, tolerant of leading/trailing symbols and thousands separators. */
export function parseMoney(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const clean = String(value).replace(/[^\d.,-]/g, '');
    if (!clean) return null;
    // Handle "1.234,56" (EU) vs "1,234.56" (US) by keeping the last separator.
    const lastDot = clean.lastIndexOf('.');
    const lastComma = clean.lastIndexOf(',');
    let normalized = clean;
    if (lastComma > lastDot) normalized = clean.replace(/\./g, '').replace(',', '.');
    else normalized = clean.replace(/,/g, '');
    const n = Number.parseFloat(normalized);
    return Number.isFinite(n) ? n : null;
}

/** Map a currency symbol to an ISO code (falls back to the market currency). */
export function currencyFromText(text: string | null | undefined, fallback: string): string {
    if (!text) return fallback;
    if (text.includes('£')) return 'GBP';
    if (text.includes('€')) return 'EUR';
    if (text.includes('$')) return 'USD';
    if (text.includes('zł')) return 'PLN';
    if (text.includes('Kč')) return 'CZK';
    if (text.includes('kr')) return 'SEK';
    return fallback;
}

/** Relative upload text ("2 days ago") → approximate ISO timestamp. */
export function relativeToIso(text: string | null | undefined): string | null {
    if (!text) return null;
    const t = text.trim().toLowerCase();
    if (!t) return null;
    if (t.includes('today') || t.includes('just now') || t.includes('minute')) return new Date().toISOString();
    if (t.includes('yesterday')) return new Date(Date.now() - 86_400_000).toISOString();
    const m = t.match(/(\d+)\s*(second|minute|hour|day|week|month|year)/);
    if (!m) return null;
    const n = Number.parseInt(m[1], 10);
    const unit = m[2];
    const ms: Record<string, number> = {
        second: 1000,
        minute: 60_000,
        hour: 3_600_000,
        day: 86_400_000,
        week: 604_800_000,
        month: 2_592_000_000,
        year: 31_536_000_000,
    };
    return new Date(Date.now() - n * (ms[unit] ?? 86_400_000)).toISOString();
}

/**
 * Parse the structured card summary string that Vinted renders on catalog
 * tiles: "TITLE, Brand: X, Condition: Y, Size: Z, 12.00 $, 13.30 $".
 */
export function parseCardSummary(summary: string, market: MarketConfig): {
    title: string | null;
    brand: string | null;
    condition: string | null;
    size: string | null;
    price: number | null;
    totalPrice: number | null;
    currency: string;
} {
    const text = summary.trim();
    const brandMatch = /Brand:\s*([^,]+)/i.exec(text);
    const conditionMatch = /Condition:\s*([^,]+)/i.exec(text);
    const sizeMatch = /Size:\s*([^,]+)/i.exec(text);

    let title: string | null = null;
    const cutPoints = [brandMatch?.index, conditionMatch?.index, sizeMatch?.index].filter(
        (i): i is number => typeof i === 'number',
    );
    const cut = cutPoints.length ? Math.min(...cutPoints) : -1;
    if (cut >= 0) {
        title = text.slice(0, cut).replace(/,\s*$/, '').trim() || null;
    } else {
        title = text.split(',')[0]?.trim() || null;
    }

    const moneyMatches = [...text.matchAll(/(\d[\d.,]*)\s*(?:[$£€]|zł|Kč|kr)/g)].map((m) =>
        Number.parseFloat(m[1].replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')),
    );
    const price = moneyMatches.length ? moneyMatches[moneyMatches.length - (moneyMatches.length >= 2 ? 2 : 1)] ?? null : null;
    const totalPrice = moneyMatches.length >= 2 ? moneyMatches[moneyMatches.length - 1] : null;

    return {
        title,
        brand: brandMatch ? brandMatch[1].trim() : null,
        condition: conditionMatch ? conditionMatch[1].trim() : null,
        size: sizeMatch ? sizeMatch[1].trim() : null,
        price: Number.isFinite(price as number) ? (price as number) : null,
        totalPrice: Number.isFinite(totalPrice as number) ? totalPrice : null,
        currency: currencyFromText(text, market.currency),
    };
}

/** Extract a numeric item id from any Vinted item URL, slug, or raw id. */
export function extractItemId(value: string | null | undefined): string | null {
    if (!value) return null;
    const s = String(value).trim();
    if (/^\d+$/.test(s)) return s;
    const m = /\/items\/(\d+)/.exec(s);
    return m ? m[1] : null;
}

/** Extract a numeric member id from a member URL, id-username slug, or raw id. */
export function extractMemberId(value: string | null | undefined): string | null {
    if (!value) return null;
    const s = String(value).trim();
    if (/^\d+$/.test(s)) return s;
    const m = /\/member\/(\d+)/.exec(s);
    if (m) return m[1];
    const slug = /^(\d+)-/.exec(s);
    return slug ? slug[1] : null;
}

export class VintedClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;
    private readonly maxRetries: number;
    private readonly market: MarketConfig;
    private cookies: Record<string, string> = {};
    private warmedUp = false;
    private sessionSeeded = false;
    /** Reused proxy connections — building one per request costs a fresh handshake. */
    private readonly dispatchers = new Map<string, ProxyAgent>();

    constructor(opts: VintedClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
        this.maxRetries = opts.maxRetries ?? 4;
        this.market = resolveMarket(opts.country);
    }

    get base(): string {
        return `https://${this.market.domain}`;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(options: FetchOptions, withCookies: boolean): Record<string, string> {
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            'Accept-Language': this.market.language,
            'Accept': options.json
                ? 'application/json, text/plain, */*'
                : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Encoding': 'gzip, deflate, br',
            'Connection': 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': options.json ? 'empty' : 'document',
            'Sec-Fetch-Mode': options.json ? 'cors' : 'navigate',
            'Sec-Fetch-Site': 'same-origin',
            'Cache-Control': 'no-cache',
        };
        if (options.referer) headers['Referer'] = options.referer;
        if (withCookies) {
            const cookieStr = Object.entries(this.cookies)
                .map(([k, v]) => `${k}=${v}`)
                .join('; ');
            if (cookieStr) headers['Cookie'] = cookieStr;
        }
        return headers;
    }

    private async rawFetch(url: string, options: FetchOptions, withCookies: boolean): Promise<{
        ok: boolean;
        status: number;
        body: string;
    }> {
        let dispatcher: ProxyAgent | undefined;
        try {
            const proxyUrl = await this.getProxyUrl();
            if (proxyUrl) {
                dispatcher = this.dispatchers.get(proxyUrl);
                if (!dispatcher) {
                    dispatcher = new ProxyAgent(proxyUrl);
                    // Sessions rotate, so keep the pool small and bounded.
                    if (this.dispatchers.size >= 32) {
                        const oldest = this.dispatchers.keys().next().value;
                        if (oldest) {
                            this.dispatchers.get(oldest)?.close().catch(() => undefined);
                            this.dispatchers.delete(oldest);
                        }
                    }
                    this.dispatchers.set(proxyUrl, dispatcher);
                }
            }
        } catch {
            dispatcher = undefined;
        }

        try {
            const resp = await undiciFetch(url, {
                headers: this.buildHeaders(options, withCookies),
                dispatcher,
                redirect: 'follow',
            } as Parameters<typeof undiciFetch>[1]);

            // Always capture the session the marketplace hands back — later
            // calls reuse it; search and item pages do not require it.
            const setCookie = resp.headers.getSetCookie?.() ?? [];
            Object.assign(this.cookies, parseSetCookies(setCookie));

            const body = await resp.text();
            return { ok: resp.ok, status: resp.status, body };
        } catch {
            // Deliberately swallow the raw error (it can leak the target URL or
            // connection details). Callers see a clean failure via ok/status.
            return { ok: false, status: 0, body: '' };
        }
    }

    /**
     * Fetch a page/JSON document with retries and session rotation. On a
     * challenge response the request is retried stateless before giving up.
     */
    private async fetchText(url: string, options: FetchOptions = {}): Promise<{ ok: boolean; body: string }> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            const withCookies = !options.stateless && Object.keys(this.cookies).length > 0;
            const result = await this.rawFetch(url, options, withCookies);

            if (result.ok) return { ok: true, body: result.body };

            if (result.status === 403 || result.status === 429 || result.status === 503 || result.status === 502) {
                // A warm session can get challenged — retry without cookies.
                if (withCookies) {
                    const anon = await this.rawFetch(url, options, false);
                    if (anon.ok) return { ok: true, body: anon.body };
                }
                await sleep(300 * attempt + Math.floor(Math.random() * 250));
                continue;
            }

            if (result.status === 404) return { ok: false, body: '' };
            await sleep(200 * attempt);
        }
        return { ok: false, body: '' };
    }

    private async fetchJson(url: string, referer?: string): Promise<Record<string, unknown> | null> {
        // Structured catalog calls reuse the session; seed it only when needed.
        await this.ensureSession();
        const { ok, body } = await this.fetchText(url, { json: true, referer });
        if (!ok || !body) return null;
        try {
            return JSON.parse(body) as Record<string, unknown>;
        } catch {
            return null;
        }
    }

    /**
     * Warm up before collecting. Search and item pages need no session, so
     * this stays lightweight; a session is seeded on demand when a feature
     * needs structured catalog access.
     */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Session ready');
        this.warmedUp = true;
    }

    /** Seed a session (only when a feature needs it). */
    private async ensureSession(): Promise<void> {
        if (this.sessionSeeded) return;
        this.sessionSeeded = true;
        await this.fetchText(`${this.base}/`, {});
    }

    /** Parse catalog tiles from a search / category / brand document. */
    private parseCards(html: string): VintedCard[] {
        const $ = cheerio.load(html);
        const cards: VintedCard[] = [];
        let position = 0;

        $('a[data-testid$="--overlay-link"]').each((_, el) => {
            const $el = $(el);
            const testId = $el.attr('data-testid') ?? '';
            const idMatch = /product-item-id-(\d+)/.exec(testId);
            const href = $el.attr('href') ?? '';
            const summary = $el.attr('title') ?? '';

            const container = $el.closest('div[data-testid^="product-item-id-"]');
            const itemId = idMatch ? idMatch[1] : null;
            const imgSrc = container.find('img[data-testid$="--image--img"]').attr('src')
                ?? container.find('img').first().attr('src')
                ?? null;
            const favouriteLabel = container.find('[data-testid$="--favourite"]').attr('aria-label') ?? '';
            const favCount = /favorited by (\d+)/i.exec(favouriteLabel);
            const bumpText = container.find('[data-testid$="--bump-text"]').first().text().trim();

            const parsed = parseCardSummary(summary || ($el.text() ?? ''), this.market);
            const priceText = container.find('[data-testid$="--price-text"]').first().text().trim();
            const price = parsed.price ?? parseMoney(priceText);

            // Skip landscape promo tiles that are not real listings.
            if (!idMatch && !/\/items\/\d+/.test(href)) return;

            position += 1;
            cards.push({
                id: itemId,
                url: href ? (href.startsWith('http') ? href : `${this.base}${href}`) : null,
                title: parsed.title,
                brand: parsed.brand,
                condition: parsed.condition,
                size: parsed.size,
                price,
                totalPrice: parsed.totalPrice,
                currency: parsed.currency,
                imageUrl: imgSrc,
                likesCount: favCount ? Number.parseInt(favCount[1], 10) : null,
                promoted: bumpText.length > 0,
                position,
            });
        });

        return cards;
    }

    /**
     * Search the live catalog by keyword with optional filters.
     * Filters that the marketplace does not support are simply not sent.
     */
    async searchCatalog(
        keyword: string,
        options: {
            page?: number;
            order?: string;
            brandId?: string;
            conditionId?: string;
            minPrice?: number;
            maxPrice?: number;
        } = {},
    ): Promise<SearchResult> {
        const params = new URLSearchParams();
        if (keyword) params.set('search_text', keyword);
        params.set('page', String(options.page ?? 1));
        if (options.order) params.set('order', options.order);
        if (options.brandId) params.set('brand_ids[]', options.brandId);
        if (options.conditionId) params.set('status_ids[]', options.conditionId);
        if (options.minPrice != null) params.set('price_from', String(options.minPrice));
        if (options.maxPrice != null) params.set('price_to', String(options.maxPrice));

        const url = `${this.base}/catalog?${params.toString()}`;
        const { ok, body } = await this.fetchText(url, { referer: this.base });
        if (!ok) return { cards: [], hasMore: false };
        const cards = this.parseCards(body);
        return { cards, hasMore: cards.length > 0 };
    }

    /** Collect any catalog page by URL (search, category, brand feed). */
    async fetchCatalogPage(url: string): Promise<SearchResult> {
        const { ok, body } = await this.fetchText(url, { referer: this.base });
        if (!ok) return { cards: [], hasMore: false };
        const cards = this.parseCards(body);
        return { cards, hasMore: cards.length > 0 };
    }

    /** Resolve a brand name to its catalog brand id (used for a true brand filter). */
    async resolveBrandId(name: string): Promise<string | null> {
        const trimmed = name.trim();
        if (!trimmed) return null;
        const data = await this.fetchJson(
            `${this.base}/api/v2/brands?keyword=${encodeURIComponent(trimmed)}`,
            this.base,
        );
        const brands = data?.brands;
        if (!Array.isArray(brands)) return null;
        const exact = brands.find((b) => String((b as Record<string, unknown>).title ?? '').toLowerCase() === trimmed.toLowerCase());
        const chosen = (exact ?? brands[0]) as Record<string, unknown> | undefined;
        const id = chosen?.id;
        return id != null ? String(id) : null;
    }

    /**
     * Build a detail request URL. A canonical slug path is used when the input
     * already carries one; otherwise a placeholder slug keeps the request on
     * the stable, fast path.
     */
    private itemRequestUrl(value: string): string | null {
        const id = extractItemId(value);
        if (!id) return null;

        try {
            const parsed = new URL(value);
            const m = /\/items\/(\d+)-([^/?#]+)/.exec(parsed.pathname);
            if (m) return `${this.base}/items/${m[1]}-${m[2]}`;
        } catch {
            /* not a URL — treat as an id or slug below */
        }

        const slug = /\/items\/(\d+)-([^/?#]+)/.exec(value);
        if (slug) return `${this.base}/items/${slug[1]}-${slug[2]}`;
        return `${this.base}/items/${id}-item`;
    }

    /**
     * Collect full listing details for an item (id, slug, or URL).
     * Returns a normalized bag of fields plus the resolved canonical URL.
     */
    async getItemDetail(value: string): Promise<{ fields: Record<string, unknown>; url: string } | null> {
        const requestUrl = this.itemRequestUrl(value);
        if (!requestUrl) return null;
        const { ok, body } = await this.fetchText(requestUrl, { referer: this.base, stateless: true });
        if (!ok || !body) return null;
        const fields = this.parseItemDetail(body);
        if (!fields) return null;
        const canonical = s(fields.canonicalUrl);
        const id = extractItemId(value);
        return { fields, url: canonical ?? (id ? `${this.base}/items/${id}` : requestUrl) };
    }

    /** Parse a listing document into normalized fields. */
    private parseItemDetail(html: string): Record<string, unknown> | null {
        const $ = cheerio.load(html);

        const title =
            ($('h1').first().text().trim() ||
                $('meta[property="og:title"]').attr('content')?.replace(/\s*\|\s*Vinted\s*$/i, '').trim() ||
                '').trim() || null;

        const text = (selector: string): string | null => {
            const t = $(selector).first().text().replace(/\s+/g, ' ').trim();
            return t || null;
        };

        const description = text('[itemprop="description"]');
        const priceText = text('[data-testid="item-price"]');
        const totalText = text('[data-testid="total-combined-price"]');

        if (!title && !priceText && !description) return null;

        // Images: main photo first, then the gallery.
        const images: string[] = [];
        $('img[data-testid^="item-photo-"]').each((_, el) => {
            const src = $(el).attr('src');
            if (src && !images.includes(src)) images.push(src);
        });
        const ogImage = $('meta[property="og:image"]').attr('content') ?? null;
        if (ogImage && !images.includes(ogImage)) images.unshift(ogImage);

        const brandLink = $('a[href^="/brand/"]').first();
        const brandHref = brandLink.attr('href') ?? '';
        const brandIdMatch = /\/brand\/(\d+)/.exec(brandHref);
        const brand = brandLink.find('[itemprop="name"]').first().text().trim() || brandLink.text().trim() || null;

        const size = text('[data-testid="item-attributes-size"] [itemprop="size"]');
        const condition = text('[data-testid="item-attributes-status"] [itemprop="status"]');
        const color = text('[itemprop="color"]');
        const material = text('[itemprop="material"]');
        const uploaded = text('[data-testid="item-attributes-upload_date"] [itemprop="upload_date"]');

        // Categories from the breadcrumb trail.
        const crumbs: string[] = [];
        $('a[data-testid="breadcrumb"]').each((_, el) => {
            const t = $(el).text().trim();
            if (t) crumbs.push(t);
        });

        // Seller block (avatar cell links to /member/{id}).
        const memberLink = $('a[href^="/member/"]').filter((_, el) => /\/member\/\d+$/.test($(el).attr('href') ?? '')).first();
        const memberHref = memberLink.attr('href') ?? '';
        const sellerIdMatch = /\/member\/(\d+)/.exec(memberHref);
        const sellerUsername = memberLink.find('[data-testid="profile-username"]').first().text().trim()
            || memberLink.find('[itemprop="name"]').first().text().trim()
            || null;
        const sellerAvatar = memberLink.find('img').first().attr('src') ?? null;

        // A listing page that still offers a checkout/offer action is live;
        // closed listings render without either action.
        const hasBuyAction = $('[data-testid="item-buy-button"], [data-testid="item-buyer-offer-button"]').length > 0;
        const isSold = !hasBuyAction;
        const canonicalUrl = $('link[rel="canonical"]').attr('href')
            || $('meta[property="og:url"]').attr('content')
            || null;

        return {
            canonicalUrl,
            title,
            description,
            images,
            priceText,
            totalText,
            brand: brand || null,
            brandId: brandIdMatch ? brandIdMatch[1] : null,
            size,
            condition,
            color,
            material,
            uploaded,
            crumbs,
            sellerId: sellerIdMatch ? sellerIdMatch[1] : null,
            sellerUsername,
            sellerAvatar,
            isSold,
        };
    }

    /** Collect a seller's wardrobe (active inventory) page by page. */
    async getWardrobe(
        userId: string,
        options: { page?: number; perPage?: number } = {},
    ): Promise<WardrobeResult> {
        const page = options.page ?? 1;
        const perPage = options.perPage ?? DEFAULT_PAGE_SIZE;
        const url = `${this.base}/api/v2/wardrobe/${encodeURIComponent(userId)}/items?page=${page}&per_page=${perPage}`;
        const data = await this.fetchJson(url, `${this.base}/member/${userId}`);
        const items = Array.isArray(data?.items) ? (data?.items as Record<string, unknown>[]) : [];
        const pagination = (data?.pagination ?? {}) as Record<string, unknown>;
        const totalPages = typeof pagination.total_pages === 'number' ? pagination.total_pages : page;
        const totalEntries = typeof pagination.total_entries === 'number' ? pagination.total_entries : items.length;
        return {
            items,
            page,
            totalPages,
            totalEntries,
            hasMore: items.length > 0 && page < totalPages,
        };
    }

    /** Collect a seller profile (identity, location, social proof). */
    async getSellerProfile(userId: string): Promise<Record<string, unknown> | null> {
        const { ok, body } = await this.fetchText(`${this.base}/member/${encodeURIComponent(userId)}`, {
            referer: this.base,
        });
        if (!ok || !body) return null;
        const $ = cheerio.load(body);
        const username = $('[data-testid="profile-username"]').first().text().trim() || null;
        if (!username) return null;

        const followersText = $('a[href*="/followers/"]').first().text().trim();
        const followingText = $('a[href*="/following/"]').first().text().trim();
        const location = $('[data-testid="profile-location-info--content"]').first().text().trim() || null;
        const avatar = $('[data-testid="profile-username"]').closest('a,div').find('img').first().attr('src')
            || $('meta[property="og:image"]').attr('content')
            || null;

        // Rating widget: read the score from its accessible label/content.
        const ratingRoot = $('[data-testid="rating-button"]');
        const ratingLabels = [ratingRoot.attr('aria-label') ?? ''
            , ...ratingRoot.find('[aria-label]').map((_, el) => $(el).attr('aria-label') ?? '').get()]
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        const scoreMatch = /(\d[.,]\d|\d)\s*(?:\/|out of|star)/i.exec(ratingLabels) ?? /(\d[.,]\d)/.exec(ratingLabels);
        const rating = scoreMatch ? Number.parseFloat(scoreMatch[1].replace(',', '.')) : null;
        const reviewSource = ratingLabels || ratingRoot.text().replace(/\s+/g, ' ').trim();
        const reviewMatch = /(\d[\d,.]*)\s*(?:review|ratings?|feedback)/i.exec(reviewSource);

        return {
            userId,
            username,
            location,
            followers: parseMoney(followersText),
            following: parseMoney(followingText),
            rating,
            reviewCount: reviewMatch ? Number.parseInt(reviewMatch[1].replace(/[^\d]/g, ''), 10) : null,
            avatar,
        };
    }

    /** Approximate total wardrobe size for a seller (used for profile stats). */
    async getSellerListedCount(userId: string): Promise<number | null> {
        const first = await this.getWardrobe(userId, { page: 1, perPage: 1 });
        return Number.isFinite(first.totalEntries) ? first.totalEntries : null;
    }
}
