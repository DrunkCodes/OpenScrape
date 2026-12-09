/**
 * Poshmark collection core — lightweight catalog extraction with session
 * reuse, cookie handling, and layered fallbacks. Never logs raw errors:
 * callers present sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

const BASE = 'https://poshmark.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface PoshmarkClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    isJson: boolean;
    json: Record<string, unknown> | null;
}

export interface SearchResult {
    listings: Record<string, unknown>[];
    moreAvailable: boolean;
    /** Opaque continuation cursor for the next page, when one exists. */
    nextMaxId?: string;
    totalCount?: number;
}

function parseSetCookies(raw: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const cookie of raw) {
        const first = cookie.split(';')[0]?.trim() ?? '';
        const eq = first.indexOf('=');
        if (eq > 0) {
            out[first.slice(0, eq)] = first.slice(eq + 1);
        }
    }
    return out;
}

/** Extract the embedded page-state JSON, string-aware (comments/braces inside strings are safe). */
export function extractStateObject(body: string): Record<string, unknown> | null {
    const marker = 'window.__INITIAL_STATE__=';
    const idx = body.indexOf(marker);
    if (idx < 0) return null;
    const start = idx + marker.length;
    let depth = 0;
    let end = start;
    let inStr = false;
    let esc = false;
    for (let i = start; i < body.length; i++) {
        const c = body[i];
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
            if (depth === 0) { end = i + 1; break; }
        }
    }
    if (end <= start) return null;
    try {
        return JSON.parse(body.slice(start, end)) as Record<string, unknown>;
    } catch {
        return null;
    }
}

/** Find listing-like arrays in any page-state section (search, closet, brand, category…). */
function collectFromAnyState(state: Record<string, unknown>): { listings: Record<string, unknown>[]; nextMaxId?: string; totalCount?: number } {
    for (const [key, value] of Object.entries(state)) {
        if (!key.startsWith('$_') || !value || typeof value !== 'object') continue;
        const section = value as Record<string, unknown>;
        for (const container of [section.gridData, section.listingsPostData]) {
            if (!container || typeof container !== 'object') continue;
            const box = container as Record<string, unknown>;
            const data = box.data;
            if (Array.isArray(data) && data.length > 0 && data[0] && typeof data[0] === 'object' && 'id' in (data[0] as object)) {
                const more = box.more as Record<string, unknown> | undefined;
                const nextMaxId = typeof more?.next_max_id === 'string' ? more.next_max_id : undefined;
                const totalCount = typeof more?.total === 'number' ? more.total : undefined;
                return { listings: data as Record<string, unknown>[], nextMaxId, totalCount };
            }
        }
    }
    return { listings: [] };
}

export class PoshmarkClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;

    constructor(opts: PoshmarkClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(referer?: string, isApi = false, cookieSnapshot?: Record<string, string>): Record<string, string> {
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept': isApi
                ? 'application/json, text/javascript, */*; q=0.01'
                : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
            'Accept-Encoding': 'gzip, deflate, br, zstd',
            'Connection': 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'none',
            'Sec-Fetch-User': '?1',
            'Cache-Control': 'max-age=0',
            'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
        };
        if (isApi) {
            headers['X-Requested-With'] = 'XMLHttpRequest';
        }
        if (referer) {
            headers['Referer'] = referer;
        }
        const cookieJar = cookieSnapshot ?? this.cookies;
        const cookieStr = Object.entries(cookieJar)
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
        if (cookieStr) {
            headers['Cookie'] = cookieStr;
        }
        return headers;
    }

    async fetchUrl(url: string, referer?: string, isApi = false): Promise<FetchResult> {
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);

        // Snapshot cookies to avoid race conditions with concurrent tasks
        const snapshot = { ...this.cookies };
        const headers = this.buildHeaders(referer, isApi, snapshot);

        try {
            const resp = await undiciFetch(url, {
                headers,
                dispatcher,
                redirect: 'follow',
            } as Parameters<typeof undiciFetch>[1]);

            // Merge response cookies into the shared jar (safe: JS is single-threaded)
            const setCookie = resp.headers.getSetCookie?.() ?? [];
            const parsed = parseSetCookies(setCookie);
            Object.assign(this.cookies, parsed);

            const body = await resp.text();
            const contentType = resp.headers.get('content-type') ?? '';
            const isJson = contentType.includes('application/json');

            let json: Record<string, unknown> | null = null;
            if (isJson) {
                try {
                    json = JSON.parse(body) as Record<string, unknown>;
                } catch {
                    /* not valid JSON */
                }
            }

            return { ok: resp.ok, status: resp.status, body, isJson, json };
        } catch {
            // Deliberately swallow the raw error (it can leak the target URL or
            // connection details). Callers see a clean failure via ok/status.
            return { ok: false, status: 0, body: '', isJson: false, json: null };
        }
    }

    /** Fetch a page and return its embedded page-state object. */
    async getState(url: string, referer?: string): Promise<Record<string, unknown> | null> {
        const result = await this.fetchUrl(url, referer ?? BASE);
        if (!result.ok) return null;
        return extractStateObject(result.body);
    }

    /** Warm up: establish a session before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const result = await this.fetchUrl(`${BASE}/`);
        if (result.ok) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /** Search listings by keyword with optional filters; cursor-paginated. */
    async searchListings(
        query: string,
        options: {
            maxId?: string;
            sortBy?: string;
            brand?: string;
            size?: string;
            minPrice?: number;
            maxPrice?: number;
            condition?: string;
        } = {},
    ): Promise<SearchResult> {
        const params = new URLSearchParams({ type: 'listings', query });
        if (options.sortBy) params.set('sort_by', options.sortBy);
        if (options.brand) params.set('brand', options.brand);
        if (options.size) params.set('size', options.size);
        if (options.minPrice != null) params.set('price%5Bmin%5D', String(options.minPrice));
        if (options.maxPrice != null) params.set('price%5Bmax%5D', String(options.maxPrice));
        if (options.condition) params.set('condition', options.condition);
        if (options.maxId) params.set('max_id', options.maxId);

        const url = `${BASE}/search?${params.toString()}`;
        const state = await this.getState(url, BASE);
        if (state) {
            const collected = collectFromAnyState(state);
            if (collected.listings.length) {
                return {
                    listings: collected.listings,
                    moreAvailable: Boolean(collected.nextMaxId),
                    nextMaxId: collected.nextMaxId,
                    totalCount: collected.totalCount,
                };
            }
        }

        // Fallback: catalog tile extraction
        const result = await this.fetchUrl(url, BASE);
        if (!result.ok) return { listings: [], moreAvailable: false };
        const tiles = this.extractListingsFromHtml(result.body);
        return { ...tiles, nextMaxId: undefined };
    }

    /** Fetch closet listings (active or sold) for a user; cursor-paginated. */
    async getClosetListings(
        username: string,
        options: { maxId?: string; sold?: boolean } = {},
    ): Promise<SearchResult> {
        const params = new URLSearchParams({ avatars: 'false' });
        if (options.sold) params.set('availability', 'sold');
        if (options.maxId) params.set('max_id', options.maxId);

        const url = `${BASE}/closet/${encodeURIComponent(username)}?${params.toString()}`;
        const state = await this.getState(url, BASE);
        if (state) {
            const collected = collectFromAnyState(state);
            if (collected.listings.length) {
                return {
                    listings: collected.listings,
                    moreAvailable: Boolean(collected.nextMaxId),
                    nextMaxId: collected.nextMaxId,
                    totalCount: collected.totalCount,
                };
            }
        }

        // Fallback: closet tile extraction
        const result = await this.fetchUrl(url, BASE);
        if (!result.ok) return { listings: [], moreAvailable: false };
        const tiles = this.extractListingsFromHtml(result.body);
        return { ...tiles, nextMaxId: undefined };
    }

    /** Collect any catalog page by URL (search, category, brand feed). */
    async fetchCatalogPage(url: string): Promise<SearchResult> {
        const state = await this.getState(url, BASE);
        if (state) {
            const collected = collectFromAnyState(state);
            if (collected.listings.length) {
                return {
                    listings: collected.listings,
                    moreAvailable: Boolean(collected.nextMaxId),
                    nextMaxId: collected.nextMaxId,
                    totalCount: collected.totalCount,
                };
            }
        }
        const result = await this.fetchUrl(url, BASE);
        if (!result.ok) return { listings: [], moreAvailable: false };
        const tiles = this.extractListingsFromHtml(result.body);
        return { ...tiles, nextMaxId: undefined };
    }

    /** Fetch listing details by ID. */
    async getListingDetail(identifier: string): Promise<Record<string, unknown> | null> {
        const apiUrl = `${BASE}/vm-rest/listing/${encodeURIComponent(identifier)}`;
        const apiResult = await this.fetchUrl(apiUrl, BASE, true);
        if (apiResult.ok && apiResult.json) return apiResult.json;

        const url = `${BASE}/listing/-${encodeURIComponent(identifier)}`;
        const state = await this.getState(url, BASE);
        if (state) {
            const ld = state['$_listing_details'] as Record<string, unknown> | undefined;
            const details = ld?.listingDetails as Record<string, unknown> | undefined;
            if (details && ld) {
                return {
                    ...details,
                    listerData: ld.listerData,
                    presentationDetails: ld.presentationDetails,
                };
            }
        }

        const result = await this.fetchUrl(url, BASE);
        if (!result.ok) return null;
        return this.extractListingFromHtml(result.body);
    }

    /** Fetch a listing page and extract the structured listing payload. */
    async getListingStateData(url: string): Promise<{
        listingDetails: Record<string, unknown>;
        listerData: Record<string, unknown> | undefined;
        presentationDetails: Record<string, unknown> | undefined;
    } | null> {
        const state = await this.getState(url, BASE);
        if (!state) return null;
        const ld = state['$_listing_details'] as Record<string, unknown> | undefined;
        if (!ld) return null;
        const listingDetails = ld.listingDetails as Record<string, unknown> | undefined;
        if (!listingDetails) return null;
        return {
            listingDetails,
            listerData: ld.listerData as Record<string, unknown> | undefined,
            presentationDetails: ld.presentationDetails as Record<string, unknown> | undefined,
        };
    }

    /** Fetch user profile (stats, bio, verification signals). */
    async getUserProfile(username: string): Promise<Record<string, unknown> | null> {
        const url = `${BASE}/closet/${encodeURIComponent(username)}`;
        const state = await this.getState(url, BASE);
        if (state) {
            const closet = state.$_closet as Record<string, unknown> | undefined;
            const info = closet?.closetUserInfo as Record<string, unknown> | undefined;
            const data = info?.data as Record<string, unknown> | undefined;
            if (data) return data;
        }

        // Fallback: profile summary from the page structure
        const result = await this.fetchUrl(url, BASE);
        if (!result.ok) return null;
        return this.extractProfileFromHtml(result.body, username);
    }

    /** Extract listings from catalog tiles (last-resort layered fallback). */
    private extractListingsFromHtml(html: string): SearchResult {
        const $ = cheerio.load(html);
        const listings: Record<string, unknown>[] = [];
        let moreAvailable = false;

        $('a[data-et-name="listing"]').each(function (this: unknown, _: number, el: AnyNode) {
            const $el = $(el);
            const href = $el.attr('href') || null;
            const listingId = $el.attr('data-et-prop-listing_id') || null;
            const unitPos = $el.attr('data-et-prop-unit_position') || null;
            const img = $el.find('img').first();
            const title = img.attr('alt') || null;
            const imgSrc = img.attr('src') || $el.find('source[type="image/jpeg"]').last().attr('srcset') || null;

            const wrapper = $el.closest('.tile-grid-redesign__media--wrapper, .tile-grid-redesign__detail--wrapper').length
                ? $el.closest('.tile-grid-redesign__media--wrapper, .tile-grid-redesign__detail--wrapper')
                : $el.parent();
            const priceEl = wrapper.find('[class*="price"]').first();
            const priceText = priceEl.text().trim();
            const priceMatch = priceText.match(/\$[\d,.]+/);
            const price = priceMatch ? priceMatch[0] : null;
            const allPrices = priceText.match(/\$[\d,.]+/g);
            const originalPrice = allPrices && allPrices.length > 1 ? allPrices[1] : null;

            if (listingId || href) {
                listings.push({
                    title,
                    id: listingId,
                    listing_id: listingId,
                    url: href ? (href.startsWith('http') ? href : `${BASE}${href}`) : null,
                    price,
                    original_price: originalPrice,
                    cover_shot: { url: imgSrc },
                    _position: unitPos ? Number.parseInt(unitPos, 10) : listings.length + 1,
                });
            }
        });

        moreAvailable = listings.length > 0 && ($('a[href*="page="]').length > 1 || $('a[rel="next"]').length > 0);

        if (listings.length) {
            return { listings, moreAvailable };
        }

        // Layered fallbacks over structured product summaries
        $('script[type="application/ld+json"]').each(function (this: unknown, _: number, el: AnyNode) {
            if (listings.length) return;
            try {
                const data = JSON.parse($(el).html() ?? '') as Record<string, unknown>;
                if (data['@type'] === 'ItemList' && Array.isArray(data.itemListElement)) {
                    for (const item of data.itemListElement as unknown[]) {
                        const rec = item as Record<string, unknown>;
                        const listItem = (rec.item ?? rec) as Record<string, unknown>;
                        if (listItem && typeof listItem === 'object' && listItem.name) {
                            listings.push(listItem);
                        }
                    }
                }
            } catch { /* skip */ }
        });

        if (!moreAvailable) {
            moreAvailable = $('a[href*="page="]').length > 1 || $('a[rel="next"]').length > 0;
        }
        return { listings, moreAvailable };
    }

    /** Extract a single listing from its page (last-resort fallback). */
    private extractListingFromHtml(html: string): Record<string, unknown> | null {
        const $ = cheerio.load(html);

        const jsonLdScript = $('script[type="application/ld+json"]').first().html();
        if (jsonLdScript) {
            try {
                const jsonLd = JSON.parse(jsonLdScript) as Record<string, unknown>;
                if (jsonLd['@type'] === 'Product' || jsonLd['@type'] === 'Offer') {
                    return jsonLd;
                }
            } catch { /* skip */ }
        }

        const title = $('h1').first().text().trim() || $('meta[property="og:title"]').attr('content') || null;
        const price = $('[class*="price"]').first().text().trim() || null;
        const desc = $('meta[property="og:description"]').attr('content') || null;
        const img = $('meta[property="og:image"]').attr('content') || null;

        if (title) {
            return { title, description: desc, price, cover_shot: { url: img } };
        }
        return null;
    }

    /** Extract user profile summary from a closet page (last-resort fallback). */
    private extractProfileFromHtml(html: string, username: string): Record<string, unknown> | null {
        const $ = cheerio.load(html);

        const displayName = $('h1').first().text().trim() || username;
        const bio = $('[class*="bio"], [class*="description"]').first().text().trim() || null;
        const followers = $('[class*="follower"]').first().text().trim() || null;
        const avatar = $('meta[property="og:image"]').attr('content') || null;

        return { username, display_handle: username, display_name: displayName, bio, followers, avatar };
    }
}
