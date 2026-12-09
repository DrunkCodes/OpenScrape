/**
 * Leboncoin collection core — lightweight structured catalog access over a
 * warmed pooled-session transport with layered fallbacks. Never logs raw
 * errors: callers present sanitized, user-facing messages only.
 */

import { ProxyAgent, request as undiciRequest } from 'undici';

const WEB = 'https://www.leboncoin.fr';

const BROWSERS = [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
];

interface LeboncoinClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    json: Record<string, unknown> | null;
}

export interface CatalogResult {
    ads: Record<string, unknown>[];
    totals: {
        total: number | null;
        totalPro: number | null;
        totalPrivate: number | null;
        totalShippable: number | null;
        maxPages: number | null;
    };
    moreAvailable: boolean;
    nextPage: number | null;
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

interface SessionSlot {
    proxyUrl: string;
    agent: ProxyAgent;
    userAgent: string;
    healthy: boolean;
    cooldownUntil: number;
    lastUsed: number;
}

const SLOT_COOLDOWN_MS = 60_000;
const POOL_SIZE = 4;

export class LeboncoinClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private slots: SessionSlot[] = [];
    private slotIndex = 0;
    private warmedUp = false;

    constructor(opts: LeboncoinClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    /**
     * Warmed session pool. Egress sessions are expensive to establish and
     * stay valid across many requests, so each worker keeps one healthy
     * session alive (keep-alive agent) instead of paying setup on every
     * call. A session that gets challenged is benched for a cooldown and
     * the next healthy slot takes over — a run never waits on a dead slot.
     */
    private async pickSlot(): Promise<SessionSlot> {
        const now = Date.now();
        // Revive slots whose cooldown elapsed.
        for (const slot of this.slots) {
            if (!slot.healthy && now >= slot.cooldownUntil) slot.healthy = true;
        }
        let healthy = this.slots.filter((s) => s.healthy);
        // Grow the pool lazily up to POOL_SIZE.
        while (healthy.length < Math.min(POOL_SIZE, Math.max(2, this.slots.length + 1)) && this.slots.length < POOL_SIZE) {
            const created = await this.createSlot();
            if (!created) break;
            this.slots.push(created);
            healthy = this.slots.filter((s) => s.healthy);
        }
        if (!healthy.length) {
            // All slots benched (rare): force-open a replacement immediately.
            const fresh = await this.createSlot();
            if (fresh) {
                this.slots.push(fresh);
                if (this.slots.length > POOL_SIZE * 2) this.slots.shift();
                healthy = [fresh];
            } else {
                healthy = this.slots;
            }
        }
        // Prefer the least-recently-used healthy slot; pin per worker via rotation.
        healthy.sort((a, b) => a.lastUsed - b.lastUsed);
        const slot = healthy[this.slotIndex % healthy.length];
        this.slotIndex += 1;
        slot.lastUsed = now;
        return slot;
    }

    private async createSlot(): Promise<SessionSlot | null> {
        const proxyUrl = await this.getProxyUrl();
        if (!proxyUrl) return null;
        try {
            const agent = new ProxyAgent(proxyUrl);
            return {
                proxyUrl,
                agent,
                userAgent: BROWSERS[Math.floor(Math.random() * BROWSERS.length)],
                healthy: true,
                cooldownUntil: 0,
                lastUsed: 0,
            };
        } catch {
            return null;
        }
    }

    private benchSlot(slot: SessionSlot): void {
        slot.healthy = false;
        slot.cooldownUntil = Date.now() + SLOT_COOLDOWN_MS;
    }

    /**
     * One guarded fetch on a healthy pooled session. Challenged slots are
     * benched and the next healthy slot is tried within the same call.
     */
    private async raw(url: string, attempts = 4): Promise<FetchResult> {
        for (let attempt = 1; attempt <= attempts; attempt++) {
            const slot = await this.pickSlot();
            try {
                const resp = await undiciRequest(url, {
                    headers: this.pageHeaders(slot.userAgent),
                    dispatcher: slot.agent,
                    maxRedirections: 3,
                });
                const body = await resp.body.text();
                const challenged = resp.statusCode === 403 || body.includes('captcha-delivery');
                if (!challenged) {
                    let json: Record<string, unknown> | null = null;
                    const ct = String(resp.headers['content-type'] ?? '');
                    if (ct.includes('json')) {
                        try { json = JSON.parse(body) as Record<string, unknown>; } catch { json = null; }
                    }
                    return { ok: resp.statusCode >= 200 && resp.statusCode < 400, status: resp.statusCode, body, json };
                }
                // Session is burned — bench it and immediately try the next slot.
                this.benchSlot(slot);
            } catch {
                // Network-level failure: bench and rotate — never log raw errors,
                // they can leak connection details.
                this.benchSlot(slot);
            }
            await new Promise((r) => setTimeout(r, 300 + Math.floor(Math.random() * 300)));
        }
        return { ok: false, status: 0, body: '', json: null };
    }

    private pageHeaders(userAgent: string): Record<string, string> {
        return {
            'User-Agent': userAgent,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Upgrade-Insecure-Requests': '1',
        };
    }

    /** Establish a working session so the first catalog call is fast. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const res = await this.raw(`${WEB}/`, 4);
        if (res.ok) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /**
     * Keyword search over the live catalog with optional filters.
     * Page-number paginated; each page is a full structured payload.
     */
    async searchAds(options: {
        text?: string;
        categoryId?: string;
        page?: number;
        sort?: string;
        minPrice?: number;
        maxPrice?: number;
        departmentCode?: string;
        ownerType?: string;
    }): Promise<CatalogResult> {
        const params = new URLSearchParams();
        if (options.text) params.set('text', options.text);
        if (options.categoryId) params.set('category', options.categoryId);
        if (options.page && options.page > 1) params.set('page', String(options.page));
        if (options.sort && options.sort !== 'relevance') params.set('sort', options.sort);
        if (options.minPrice != null || options.maxPrice != null) {
            const min = options.minPrice != null ? String(options.minPrice) : '';
            const max = options.maxPrice != null ? String(options.maxPrice) : '';
            params.set('price', `${min}-${max}`);
        }
        if (options.departmentCode) params.set('gd', options.departmentCode);
        if (options.ownerType) params.set('f', options.ownerType === 'pro' ? 'c' : 'p');

        const qs = params.toString();
        const url = qs ? `${WEB}/recherche?${qs}` : `${WEB}/recherche`;
        const res = await this.raw(url);
        if (!res.ok) return emptyCatalog();
        return this.parseSearchPayload(res.body);
    }

    /** Collect any catalog feed by full search/category URL. */
    async fetchCatalogByUrl(url: string): Promise<CatalogResult> {
        const res = await this.raw(url);
        if (!res.ok) return emptyCatalog();
        return this.parseSearchPayload(res.body);
    }

    private parseSearchPayload(body: string): CatalogResult {
        const props = extractNextProps(body);
        const searchData = props?.searchData as Record<string, unknown> | undefined;
        if (!searchData) return emptyCatalog();
        const ads = Array.isArray(searchData.ads) ? (searchData.ads as Record<string, unknown>[]) : [];
        const maxPages = firstNumber(searchData.max_pages);
        const pageMatch = body.match(/[?&]page=(\d+)/) ?? [];
        const currentPage = Number.parseInt(pageMatch[1] ?? '1', 10) || 1;
        const nextPage = maxPages != null && currentPage < maxPages ? currentPage + 1 : null;
        return {
            ads,
            totals: {
                total: firstNumber(searchData.total),
                totalPro: firstNumber(searchData.total_pro),
                totalPrivate: firstNumber(searchData.total_private),
                totalShippable: firstNumber(searchData.total_shippable),
                maxPages,
            },
            moreAvailable: nextPage != null && ads.length > 0,
            nextPage,
        };
    }

    /** Full ad record by numeric id (or any /ad/... URL). */
    async getAdDetail(adId: string): Promise<Record<string, unknown> | null> {
        if (/^https?:\/\//.test(adId)) {
            const res = await this.raw(adId);
            if (!res.ok) return null;
            const ad = extractNextProps(res.body)?.ad as Record<string, unknown> | undefined;
            return ad && typeof ad === 'object' ? ad : null;
        }
        // Numeric-id path: the catalog routes by the ad's category slug, which
        // is discovered via a targeted catalog lookup, then the ad's own page
        // is opened for the full record.
        const found = await this.findAdUrl(adId);
        if (found) {
            const res = await this.raw(found);
            if (res.ok) {
                const ad = extractNextProps(res.body)?.ad as Record<string, unknown> | undefined;
                if (ad && typeof ad === 'object') return ad;
            }
        }
        return null;
    }

    /** Discover the canonical ad URL for a numeric id via the catalog. */
    private async findAdUrl(adId: string): Promise<string | null> {
        const card = await this.findAdCard(adId);
        return card ? card.url : null;
    }

    /** Discover the canonical ad card (url + subject + price) for a numeric id. */
    async findAdCard(adId: string): Promise<{ url: string; subject: string | null; price: number | null } | null> {
        const res = await this.raw(`${WEB}/recherche?text=${encodeURIComponent(adId)}`);
        if (!res.ok) return null;
        const searchData = extractNextProps(res.body)?.searchData as Record<string, unknown> | undefined;
        const ads = Array.isArray(searchData?.ads) ? (searchData!.ads as Record<string, unknown>[]) : [];
        const hit = ads.find((a) => String(a.list_id) === adId);
        if (!hit || typeof hit.url !== 'string') return null;
        const cents = firstNumber(hit.price_cents);
        const priceArr = Array.isArray(hit.price) ? hit.price : [];
        return {
            url: hit.url,
            subject: typeof hit.subject === 'string' ? hit.subject : null,
            price: cents != null ? cents / 100 : typeof priceArr[0] === 'number' ? priceArr[0] : null,
        };
    }

    /**
     * Pro store inventory + storefront profile. Accepts a boutique URL,
     * a numeric store id, or a raw slug.
     */
    async getStore(
        storeRef: string,
        page = 1,
    ): Promise<{ data: Record<string, unknown> | null; adsData: Record<string, unknown> | null }> {
        const url = storePageUrl(storeRef, page);
        if (!url) return { data: null, adsData: null };
        const res = await this.raw(url);
        if (!res.ok) return { data: null, adsData: null };
        const props = extractNextProps(res.body);
        const data = (props?.data as Record<string, unknown> | undefined) ?? null;
        const adsData = (props?.adsData as Record<string, unknown> | undefined) ?? null;
        return { data, adsData };
    }

    /** Parse the store inventory payload into ads + totals + next page. */
    parseStoreAds(adsData: Record<string, unknown> | null, page: number): CatalogResult {
        if (!adsData) return emptyCatalog();
        const ads = Array.isArray(adsData.ads) ? (adsData.ads as Record<string, unknown>[]) : [];
        const maxPages = firstNumber(adsData.max_pages);
        const nextPage = maxPages != null && page < maxPages ? page + 1 : null;
        return {
            ads,
            totals: {
                total: firstNumber(adsData.total),
                totalPro: null,
                totalPrivate: null,
                totalShippable: null,
                maxPages,
            },
            moreAvailable: nextPage != null && ads.length > 0,
            nextPage,
        };
    }

    /** Resolve a boutique URL into the canonical store id. */
    async resolveStoreId(storeRef: string): Promise<string | null> {
        const direct = extractStoreId(storeRef);
        if (direct) return direct;
        const url = storePageUrl(storeRef, 1);
        if (!url) return null;
        const res = await this.raw(url);
        if (!res.ok) return null;
        const props = extractNextProps(res.body);
        const data = props?.data as Record<string, unknown> | undefined;
        const id = firstNumber(data?.online_store_id);
        return id != null ? String(id) : null;
    }
}

function emptyCatalog(): CatalogResult {
    return {
        ads: [],
        totals: { total: null, totalPro: null, totalPrivate: null, totalShippable: null, maxPages: null },
        moreAvailable: false,
        nextPage: null,
    };
}

/** Canonical /ad/<category>/<id> URL, keeping the category slug when known. */
export function adUrlFor(adId: string, categorySlug: string | null): string {
    if (categorySlug) return `${WEB}/ad/${encodeURIComponent(categorySlug)}/${adId}`;
    return `${WEB}/ad/recherche/${adId}`;
}

/** Build a boutique page URL from a store id, boutique URL, or slug. */
export function storePageUrl(storeRef: string, page = 1): string | null {
    const ref = storeRef.trim();
    if (!ref) return null;
    if (/^https?:\/\//.test(ref)) {
        try {
            const u = new URL(ref);
            if (page > 1) u.searchParams.set('page', String(page));
            return u.toString();
        } catch {
            return null;
        }
    }
    // numeric store id without slug — the platform redirects id-only forms
    if (/^\d+$/.test(ref)) {
        const suffix = page > 1 ? `?page=${page}` : '';
        return `${WEB}/boutique/${ref}/store.htm${suffix}`;
    }
    return null;
}

/** Extract the numeric store id from a boutique URL. */
export function extractStoreId(url: string): string | null {
    const m = url.match(/\/boutique\/(\d+)/);
    return m ? m[1] : null;
}

/**
 * Extract the structured page payload embedded in Leboncoin web pages.
 * String-aware JSON extraction: braces inside strings are handled safely.
 */

/** Extract `props.pageProps` from an embedded page payload. */
export function extractNextProps(html: string): Record<string, unknown> | null {
    const marker = '<script id="__NEXT_DATA__" type="application/json">';
    const start = html.indexOf(marker);
    if (start < 0) return null;
    const from = start + marker.length;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let i = from; i < html.length; i++) {
        const c = html[i];
        if (inStr) {
            if (esc) esc = false;
            else if (c === '\\') esc = true;
            else if (c === '"') inStr = false;
            continue;
        }
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) {
                end = i + 1;
                break;
            }
        }
    }
    if (end <= from) return null;
    try {
        const data = JSON.parse(html.slice(from, end)) as Record<string, unknown>;
        const props = data.props as Record<string, unknown> | undefined;
        const pageProps = props?.pageProps;
        return pageProps && typeof pageProps === 'object' ? (pageProps as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

export { firstNumber, firstString };
