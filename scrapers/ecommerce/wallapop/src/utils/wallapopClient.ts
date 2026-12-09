/**
 * Wallapop collection core — lightweight structured catalog access with
 * rotating egress sessions and layered fallbacks. Never logs raw errors:
 * callers present sanitized, user-facing messages only.
 */

import { ProxyAgent, request as undiciRequest } from 'undici';
import { randomUUID } from 'node:crypto';
import { extractBuildId, extractNextProps } from './nextState.js';
import { MARKETS } from '../types.js';

const BASE = 'https://api.wallapop.com';
const WEB = 'https://es.wallapop.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
];

interface WallapopClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
    market?: string;
}

export interface CatalogResult {
    items: Record<string, unknown>[];
    moreAvailable: boolean;
    nextPage?: string;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    json: Record<string, unknown> | null;
}

export interface ItemDetail {
    core: Record<string, unknown> | null;
    page: Record<string, unknown> | null;
    sellerPage: Record<string, unknown> | null;
}

function firstNumber(...values: unknown[]): number | null {
    for (const v of values) {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v === 'string' && v.trim()) {
            const n = Number.parseFloat(v.replace(/[^0-9.\-]/g, ''));
            if (Number.isFinite(n)) return n;
        }
    }
    return null;
}

function firstString(...values: unknown[]): string | null {
    for (const v of values) {
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return null;
}

export class WallapopClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private market: string;
    private deviceId: string;
    private userAgent: string;
    private buildId: string | null = null;
    private warmedUp = false;

    constructor(opts: WallapopClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
        this.market = (opts.market ?? 'ES').toUpperCase();
        this.deviceId = randomUUID();
        this.userAgent = BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private webOrigin(): string {
        const m = MARKETS[this.market];
        return m ? `https://${m.subdomain}.wallapop.com` : WEB;
    }

    private marketCenter(): { latitude: number; longitude: number } {
        const m = MARKETS[this.market] ?? MARKETS.ES;
        return { latitude: m.latitude, longitude: m.longitude };
    }

    private async dispatcher(): Promise<ProxyAgent | undefined> {
        try {
            const proxyUrl = await this.getProxyUrl();
            return proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
        } catch {
            return undefined;
        }
    }

    private catalogHeaders(): Record<string, string> {
        return {
            'User-Agent': this.userAgent,
            'Accept': 'application/json, text/plain, */*',
            'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
            'x-deviceos': '0',
            'x-deviceid': this.deviceId,
            'Origin': this.webOrigin(),
            'Referer': `${this.webOrigin()}/`,
        };
    }

    private pageHeaders(): Record<string, string> {
        return {
            'User-Agent': this.userAgent,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        };
    }

    private dataHeaders(): Record<string, string> {
        return {
            'User-Agent': this.userAgent,
            'Accept': 'application/json',
            'x-nextjs-data': '1',
        };
    }

    private async raw(url: string, headers: Record<string, string>): Promise<FetchResult> {
        const dispatcher = await this.dispatcher();
        try {
            const resp = await undiciRequest(url, { headers, dispatcher, maxRedirections: 3 });
            const body = await resp.body.text();
            let json: Record<string, unknown> | null = null;
            const ct = String(resp.headers['content-type'] ?? '');
            if (ct.includes('json')) {
                try {
                    json = JSON.parse(body) as Record<string, unknown>;
                } catch {
                    json = null;
                }
            }
            return { ok: resp.statusCode >= 200 && resp.statusCode < 400, status: resp.statusCode, body, json };
        } catch {
            // Deliberately swallow the raw error — it can leak connection details.
            return { ok: false, status: 0, body: '', json: null };
        }
    }

    /** Establish a session and cache the web build id used by page fallbacks. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const res = await this.raw(`${this.webOrigin()}/`, this.pageHeaders());
        if (res.ok) {
            this.buildId = extractBuildId(res.body);
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    private async ensureBuildId(): Promise<string | null> {
        if (this.buildId) return this.buildId;
        const res = await this.raw(`${this.webOrigin()}/`, this.pageHeaders());
        if (res.ok) this.buildId = extractBuildId(res.body);
        return this.buildId;
    }

    /**
     * Keyword search over the live catalog with optional filters.
     * Cursor-paginated via the platform's opaque next-page token.
     */
    async searchItems(
        keywords: string,
        options: {
            nextPage?: string;
            orderBy?: string;
            minPrice?: number;
            maxPrice?: number;
            condition?: string;
            latitude?: number;
            longitude?: number;
        } = {},
    ): Promise<CatalogResult> {
        const center = this.marketCenter();
        const params = new URLSearchParams({
            keywords,
            latitude: String(options.latitude ?? center.latitude),
            longitude: String(options.longitude ?? center.longitude),
            order_by: options.orderBy ?? 'newest',
            section_type: 'organic_search_results',
            source: 'web',
            filters_source: 'deck',
            types: 'item',
        });
        if (options.minPrice != null) params.set('min_sale_price', String(options.minPrice));
        if (options.maxPrice != null) params.set('max_sale_price', String(options.maxPrice));
        if (options.condition) params.set('item_condition', options.condition);
        if (options.nextPage) {
            params.delete('keywords');
            params.delete('latitude');
            params.delete('longitude');
            params.delete('order_by');
            params.set('next_page', options.nextPage);
        }

        const res = await this.raw(`${BASE}/api/v3/search/section?${params.toString()}`, this.catalogHeaders());
        if (!res.ok || !res.json) return { items: [], moreAvailable: false };
        return this.parseSectionPayload(res.json);
    }

    /** Collect any catalog feed by full URL (search, category, user, product). */
    async fetchCatalogByUrl(url: string): Promise<CatalogResult> {
        const res = await this.raw(url, this.catalogHeaders());
        if (!res.ok || !res.json) return { items: [], moreAvailable: false };
        return this.parseSectionPayload(res.json);
    }

    private parseSectionPayload(payload: Record<string, unknown>): CatalogResult {
        const data = payload.data as Record<string, unknown> | undefined;
        const section = data?.section as Record<string, unknown> | undefined;
        const items = Array.isArray(section?.items) ? (section?.items as Record<string, unknown>[]) : [];
        const meta = payload.meta as Record<string, unknown> | undefined;
        const nextPage = typeof meta?.next_page === 'string' ? meta.next_page : undefined;
        return { items, moreAvailable: Boolean(nextPage), nextPage };
    }

    /** Full active inventory for one seller. */
    async getUserItems(userId: string): Promise<CatalogResult> {
        const res = await this.raw(`${BASE}/api/v3/users/${encodeURIComponent(userId)}/items`, this.catalogHeaders());
        if (!res.ok || !res.json) return { items: [], moreAvailable: false };
        const data = res.json.data;
        const items = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
        return { items, moreAvailable: false };
    }

    /** Public seller profile record. */
    async getUserProfile(userId: string): Promise<Record<string, unknown> | null> {
        const res = await this.raw(`${BASE}/api/v3/users/${encodeURIComponent(userId)}`, this.catalogHeaders());
        if (res.ok && res.json) return res.json;
        return null;
    }

    /**
     * Full seller identity: the profile record plus the layered page payload
     * that carries storefront-level stats.
     */
    async getUserProfileFull(handle: string): Promise<{
        profile: Record<string, unknown>;
        page: Record<string, unknown> | null;
        userId: string;
    } | null> {
        const userId = await this.resolveUserId(handle);
        let profile: Record<string, unknown> | null = null;
        if (userId) {
            profile = await this.getUserProfile(userId);
        }
        if (!profile) return null;
        const resolvedId = firstString(profile.id as string) ?? userId ?? handle;
        const webSlug = firstString(profile.web_slug as string, profile.webSlug as string);
        const page = await this.getUserPagePayload(webSlug, resolvedId);
        return { profile, page, userId: resolvedId };
    }

    /**
     * Resolve a seller identifier from a closet/profile URL or raw username.
     * Wallapop usernames are display handles — the platform identity is an id.
     */
    async resolveUserId(handle: string): Promise<string | null> {
        const direct = await this.raw(`${BASE}/api/v3/users/${encodeURIComponent(handle)}`, this.catalogHeaders());
        if (direct.ok && direct.json && typeof direct.json.id === 'string') return direct.json.id;

        // Try the profile page route: /user/<slug> where slug may embed the id suffix.
        const webRes = await this.raw(`${this.webOrigin()}/user/${encodeURIComponent(handle)}`, this.pageHeaders());
        if (webRes.ok) {
            const props = extractNextProps(webRes.body);
            const user = props?.user as Record<string, unknown> | undefined;
            if (user && typeof user.id === 'string') return user.id;
        }
        return null;
    }

    /**
     * Listing details. The catalog record endpoint is fetched first, then the
     * listing page payload is layered in for storefront-level context.
     */
    async getItemDetail(itemIdOrSlug: string): Promise<ItemDetail> {
        let slug = itemIdOrSlug;
        let core: Record<string, unknown> | null = null;

        const looksLikeSlug = itemIdOrSlug.includes('-') && !/^[0-9a-z]{10,14}$/.test(itemIdOrSlug);
        if (!looksLikeSlug) {
            const res = await this.raw(`${BASE}/api/v3/items/${encodeURIComponent(itemIdOrSlug)}`, this.catalogHeaders());
            if (res.ok && res.json) {
                core = res.json;
                slug = firstString(res.json.slug as string, res.json.web_slug as string) ?? itemIdOrSlug;
            } else {
                // Some ids are already slugs without dashes.
                slug = itemIdOrSlug;
            }
        }

        const page = await this.getItemPagePayload(slug);
        if (!core && page) {
            core = (page.item as Record<string, unknown> | undefined) ?? null;
        }
        const sellerPage = (page?.itemSeller as Record<string, unknown> | undefined) ?? null;
        return { core, page, sellerPage };
    }

    /** Structured listing page payload (includes storefront-level context). */
    async getItemPagePayload(slug: string): Promise<Record<string, unknown> | null> {
        const buildId = await this.ensureBuildId();
        if (buildId) {
            const res = await this.raw(`${this.webOrigin()}/_next/data/${buildId}/es/item/${encodeURIComponent(slug)}.json`, this.dataHeaders());
            if (res.ok && res.json) {
                const props = res.json.pageProps as Record<string, unknown> | undefined;
                if (props && typeof props === 'object') return props;
            }
        }
        const htmlRes = await this.raw(`${this.webOrigin()}/item/${encodeURIComponent(slug)}`, this.pageHeaders());
        if (htmlRes.ok) return extractNextProps(htmlRes.body);
        return null;
    }

    /** Structured profile page payload (stats, counters, verification). */
    async getUserPagePayload(webSlug: string | null, userId: string | null): Promise<Record<string, unknown> | null> {
        const buildId = await this.ensureBuildId();
        const slug = webSlug ?? userId;
        if (!slug || !buildId) return null;
        const res = await this.raw(`${this.webOrigin()}/_next/data/${buildId}/es/user/${encodeURIComponent(slug)}.json`, this.dataHeaders());
        if (res.ok && res.json) {
            const props = res.json.pageProps as Record<string, unknown> | undefined;
            if (props && typeof props === 'object') return props;
        }
        return null;
    }

    /** Full-size image URL from the platform CDN variants. */
    static bestImageUrl(images: unknown): string | null {
        if (!Array.isArray(images) || !images.length) return null;
        const first = images[0] as Record<string, unknown>;
        const urls = first?.urls as Record<string, unknown> | undefined;
        return firstString(
            urls?.big as string,
            urls?.medium as string,
            urls?.original as string,
        );
    }

    static allImageUrls(images: unknown): string[] {
        if (!Array.isArray(images)) return [];
        const out: string[] = [];
        for (const img of images) {
            const rec = img as Record<string, unknown>;
            const urls = rec?.urls as Record<string, unknown> | undefined;
            const u = firstString(urls?.big as string, urls?.medium as string);
            if (u && !out.includes(u)) out.push(u);
        }
        return out;
    }

    static priceOf(item: Record<string, unknown>): { amount: number | null; currency: string | null } {
        const price = item.price as Record<string, unknown> | undefined;
        const cash = price?.cash as Record<string, unknown> | undefined;
        const amount = firstNumber(cash?.amount, price?.amount, item.price as number);
        const currency = firstString(cash?.currency as string, price?.currency as string) ?? 'EUR';
        return { amount, currency };
    }
}

export { firstNumber, firstString };
