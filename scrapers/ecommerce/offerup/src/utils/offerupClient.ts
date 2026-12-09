/**
 * OfferUp collection core — lightweight catalog extraction with session
 * reuse and layered fallbacks. Never logs raw errors: callers present
 * sanitized, user-facing messages only.
 *
 * Implementation notes for future maintainers (not user-facing):
 *  - Search/category/seller pages publish a structured catalog payload inside
 *    the server-rendered document (`__NEXT_DATA__` → `initialApolloState`).
 *  - Individual listing records and seller inventory come from the site's own
 *    structured data service (`POST /api/graphql`) — no browser required.
 *  - Listing detail pages in the browser are challenge-protected, which is why
 *    details are collected through the structured data service instead.
 *  - Results are localized by region, so a residential connection matters.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

const BASE = 'https://offerup.com';
const GRAPHQL_URL = `${BASE}/api/graphql`;
const ITEM_PATH = '/item/detail/';
/** Session cookie in which the site keeps the area a visitor is browsing. */
const LOCATION_COOKIE = 'ou.location';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

export interface OfferUpClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    isJson: boolean;
    json: Record<string, unknown> | null;
    /** True when the site returned a challenge/interstitial instead of content. */
    challenged: boolean;
}

/** One normalized search card extracted from a catalog page. */
export interface SearchCard {
    listingId: string | null;
    title: string | null;
    price: string | number | null;
    conditionText: string | null;
    flags: string[];
    imageUrl: string | null;
    locationName: string | null;
    isFirmPrice: boolean | null;
    vehicleMiles: number | null;
}

export interface SearchResult {
    listings: SearchCard[];
    pageCursor: string | null;
    /** True when the site served a challenge/interstitial for this request. */
    challenged: boolean;
    /** True when the request itself failed (network / status). */
    failed: boolean;
}

export interface SellerListingsResult {
    listings: Record<string, unknown>[];
    pageCursor: string | null;
    failed: boolean;
}

export interface SearchOptions {
    radius?: string;
    sort?: string;
    condition?: string;
    minPrice?: number;
    maxPrice?: number;
    category?: string;
    /** Target area (US ZIP code). When set, results come from that area and
     *  `radius` is measured from it instead of from the connection's region. */
    location?: string;
}

/** Human-readable area behind a ZIP code, used for run messaging. */
export interface ResolvedLocation {
    city: string | null;
    state: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
}

const LISTING_DETAIL_FIELDS = `
    listingId id listingType title description price originalPrice condition conditionText conditionDisplayText
    state isSold quantity viewCount badges sku isStale isRemoved isArchived isUnlisted postDate lastEdited
    ownerId isFirmOnPrice promotedDate
    photos { uuid small { url width height } medium { url width height } }
    owner { id profile { firstName lastName last_name name userId verified isEmailVerified location { name } } }
    category { id name level }
    details { key value }
    distance { unit value }
    media { type width height }
    shippingOptions { name }`;

const LISTING_DETAIL_QUERY = `query ListingDetail($listingId: ID!) {
  listing(listingId: $listingId) {${LISTING_DETAIL_FIELDS}
  }
}`;

const SELLER_LISTINGS_QUERY = `query SellerInventory($userId: String!, $limit: Int) {
  userListings(userId: $userId, limit: $limit) {
    pageCursor
    listings {
      listingId title description price originalPrice condition conditionText conditionDisplayText
      state isSold quantity viewCount sku postDate lastEdited ownerId isFirmOnPrice
      owner { id profile { firstName lastName last_name name userId location { name } } }
      badges
      photos { uuid small { url width height } medium { url width height } }
      category { id name level }
      details { key value }
      distance { unit value }
      shippingOptions { name }
    }
  }
}`;

const GEOCODE_QUERY = `query GeocodeLocation($input: GeocodeLocationInput!) {
  geocodeLocation(input: $input) {
    location { city state zipCode longitude latitude }
  }
}`;

const SELLER_PROFILE_QUERY = `query SellerProfile($userId: Int!) {
  publicProfile(userId: $userId) {
    firstName lastName last_name name userId verified isEmailVerified followers location { name }
  }
}`;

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

function isChallengeBody(body: string, status: number): boolean {
    if (status === 403 || status === 429 || status === 503) return true;
    const head = body.slice(0, 4000).toLowerCase();
    return head.includes('just a moment') || head.includes('cf-challenge') || head.includes('enable javascript and cookies');
}

/** Read the server-rendered structured catalog payload from a page document. */
export function extractNextData(html: string): Record<string, unknown> | null {
    const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) return null;
    try {
        return JSON.parse(match[1]) as Record<string, unknown>;
    } catch {
        return null;
    }
}

function asObject(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function toText(value: unknown): string | null {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return null;
}

function toNumberOrText(value: unknown): string | number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) return value.trim();
    return null;
}

/** Normalize one tile object into a search card. */
function tileToListing(tile: Record<string, unknown>): SearchCard | null {
    const listing = asObject(tile.listing);
    if (!listing) return null;
    const image = asObject(listing.image);
    const listingId = toText(listing.listingId);
    if (!listingId) return null;
    return {
        listingId,
        title: toText(listing.title),
        price: toNumberOrText(listing.price),
        conditionText: toText(listing.conditionText),
        flags: asArray(listing.flags).map((f) => String(f)),
        imageUrl: toText(image?.url),
        locationName: toText(listing.locationName),
        isFirmPrice: typeof listing.isFirmPrice === 'boolean' ? listing.isFirmPrice : null,
        vehicleMiles: typeof listing.vehicleMiles === 'number' ? listing.vehicleMiles : null,
    };
}

/** Pull listing tiles + continuation cursor out of the page's structured payload. */
export function collectCatalogTiles(nextData: Record<string, unknown> | null): { tiles: SearchCard[]; pageCursor: string | null } {
    if (!nextData) return { tiles: [], pageCursor: null };
    const props = asObject(nextData.props);
    const pageProps = asObject(props?.pageProps);
    if (!pageProps) return { tiles: [], pageCursor: null };

    const candidates: Array<Record<string, unknown> | undefined> = [];

    // Primary: server-rendered catalog state
    const state = asObject(pageProps.initialApolloState);
    const rootQuery = asObject(state?.ROOT_QUERY);
    if (rootQuery) {
        for (const [key, value] of Object.entries(rootQuery)) {
            if (key.startsWith('modularFeed')) {
                candidates.push(asObject(value));
            }
        }
    }

    // Secondary: the feed response rendered alongside the page
    const feedResponse = asObject(pageProps.searchFeedResponse);
    candidates.push(feedResponse);

    for (const container of candidates) {
        if (!container) continue;
        const buckets: unknown[] = [container.looseTiles];
        for (const mod of asArray(container.modules)) {
            buckets.push(asObject(mod)?.tiles);
        }
        const tiles: SearchCard[] = [];
        for (const bucket of buckets) {
            for (const raw of asArray(bucket)) {
                const tile = asObject(raw);
                if (!tile) continue;
                if (tile.tileType && String(tile.tileType) !== 'LISTING') continue;
                const card = tileToListing(tile);
                if (card) tiles.push(card);
            }
        }
        if (tiles.length) {
            return { tiles, pageCursor: toText(container.pageCursor) };
        }
    }

    return { tiles: [], pageCursor: null };
}

/** Last-resort extraction straight from the rendered tiles. */
function collectTilesFromHtml(html: string): SearchCard[] {
    const $ = cheerio.load(html);
    const cards: SearchCard[] = [];
    const seen = new Set<string>();

    $('a[href*="' + ITEM_PATH + '"]').each(function (this: unknown, _: number, el: AnyNode) {
        const $el = $(el);
        const href = $el.attr('href') ?? '';
        const match = href.match(/\/item\/detail\/([A-Za-z0-9-]+)/);
        if (!match) return;
        const listingId = match[1];
        if (seen.has(listingId)) return;
        seen.add(listingId);

        const img = $el.find('img').first();
        const title = img.attr('alt') || $el.find('[class*="title"], h3, h4').first().text().trim() || null;
        const wrapper = $el.closest('[class*="tile"], li, div');
        const priceText = wrapper.find('[class*="price"]').first().text().trim();
        const priceMatch = priceText.match(/\$[\d,.]+/);

        cards.push({
            listingId,
            title: title && title.trim() ? title.trim() : null,
            price: priceMatch ? priceMatch[0].replace('$', '').replace(',', '') : null,
            conditionText: null,
            flags: [],
            imageUrl: img.attr('src') || img.attr('data-src') || null,
            locationName: null,
            isFirmPrice: null,
            vehicleMiles: null,
        });
    });

    return cards;
}

export function listingUrl(listingId: string): string {
    return `${BASE}${ITEM_PATH}${listingId}`;
}

export class OfferUpClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;
    /** Encoded area the session is pinned to, when the user picks one. */
    private locationPin: string | null = null;

    constructor(opts: OfferUpClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    /**
     * Merge cookies the site handed back, then re-assert the pinned area so a
     * region-derived value can never replace the area the user asked for.
     */
    private mergeCookies(raw: string[]): void {
        Object.assign(this.cookies, parseSetCookies(raw));
        if (this.locationPin) this.cookies[LOCATION_COOKIE] = this.locationPin;
    }

    /**
     * Pin this session to a specific area. The site keeps the browsed area in a
     * session value, so pinning it localizes every later request — including
     * the search feed — to the requested area rather than to the region the
     * connection happens to resolve to.
     */
    setTargetLocation(location: ResolvedLocation): void {
        if (location.latitude == null || location.longitude == null) return;
        this.locationPin = encodeURIComponent(
            JSON.stringify({
                city: location.city,
                state: location.state,
                zipCode: location.zipCode,
                longitude: location.longitude,
                latitude: location.latitude,
                source: 'user',
            }),
        );
        this.cookies[LOCATION_COOKIE] = this.locationPin;
    }

    private buildHeaders(referer?: string, jsonBody = false, cookieSnapshot?: Record<string, string>): Record<string, string> {
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            'Accept-Language': 'en-US,en;q=0.9',
            Accept: jsonBody
                ? 'application/json, text/plain, */*'
                : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
            'Accept-Encoding': 'gzip, deflate, br',
            Connection: 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': jsonBody ? 'empty' : 'document',
            'Sec-Fetch-Mode': jsonBody ? 'cors' : 'navigate',
            'Sec-Fetch-Site': 'same-origin',
            'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
        };
        if (referer) headers['Referer'] = referer;
        if (jsonBody) headers['Origin'] = BASE;
        const cookieJar = cookieSnapshot ?? this.cookies;
        const cookieStr = Object.entries(cookieJar)
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
        if (cookieStr) headers['Cookie'] = cookieStr;
        return headers;
    }

    async fetchUrl(url: string, referer?: string, jsonBody = false): Promise<FetchResult> {
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);

        // Snapshot cookies to avoid race conditions with concurrent tasks
        const snapshot = { ...this.cookies };

        try {
            const resp = await undiciFetch(url, {
                headers: this.buildHeaders(referer, jsonBody, snapshot),
                dispatcher,
                redirect: 'follow',
            } as Parameters<typeof undiciFetch>[1]);

            const setCookie = resp.headers.getSetCookie?.() ?? [];
            this.mergeCookies(setCookie);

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

            return {
                ok: resp.ok,
                status: resp.status,
                body,
                isJson,
                json,
                challenged: !resp.ok && isChallengeBody(body, resp.status),
            };
        } catch {
            // Deliberately swallow the raw error (it can leak the target URL or
            // connection details). Callers see a clean failure via ok/status.
            return { ok: false, status: 0, body: '', isJson: false, json: null, challenged: false };
        }
    }

    private async postGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T | null> {
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);

        const snapshot = { ...this.cookies };

        try {
            const resp = await undiciFetch(GRAPHQL_URL, {
                method: 'POST',
                dispatcher,
                headers: {
                    ...this.buildHeaders(BASE, true, snapshot),
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ query, variables }),
            } as Parameters<typeof undiciFetch>[1]);

            const setCookie = resp.headers.getSetCookie?.() ?? [];
            this.mergeCookies(setCookie);

            const text = await resp.text();
            if (!resp.ok && isChallengeBody(text, resp.status)) return null;

            const payload = JSON.parse(text) as { data?: unknown; errors?: unknown };
            if (!payload || payload.errors) return null;
            return (payload.data ?? null) as T | null;
        } catch {
            return null;
        }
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

    private buildSearchUrl(keyword: string, options: SearchOptions): string {
        const params = new URLSearchParams({ q: keyword });
        if (options.radius) params.set('radius', options.radius);
        if (options.sort) params.set('sort', options.sort);
        if (options.condition) params.set('condition', options.condition);
        if (options.minPrice != null) params.set('price_min', String(options.minPrice));
        if (options.maxPrice != null) params.set('price_max', String(options.maxPrice));
        if (options.category) params.set('cid', options.category);
        // A target ZIP code makes the marketplace feed localize to that area.
        if (options.location) params.set('zipcode', options.location);
        return `${BASE}/search?${params.toString()}`;
    }

    /**
     * Search listings by keyword with the marketplace's own filters.
     *
     * Results are localized: a connection that resolves to a thin local area can
     * legitimately return nothing. When that happens we transparently try a
     * couple of fresh connections before reporting an empty result, so a single
     * unlucky session never produces an empty dataset.
     */
    async searchListings(keyword: string, options: SearchOptions = {}): Promise<SearchResult> {
        const url = this.buildSearchUrl(keyword, options);
        let best: SearchResult = { listings: [], pageCursor: null, challenged: false, failed: false };
        let sawSuccess = false;
        // An explicitly targeted area is authoritative: a small result set there
        // is genuinely small, so we only retry for transient failures. Without a
        // target we fall back to hunting for a better-connected region.
        const maxAttempts = options.location ? 3 : 6;
        // A full page means the local area is healthy — no need to look further.
        const healthyPageSize = 10;
        // Each attempt gets a fresh connection, so one interstitial is not the end.
        let challenged: SearchResult | null = null;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            if (attempt > 0) {
                // Let a fresh connection settle before the next try.
                await new Promise((resolve) => setTimeout(resolve, 400 + attempt * 400));
            }
            const result = await this.collectCatalogPage(url, `${BASE}/search`);
            if (result.challenged) {
                challenged = result;
                continue;
            }
            challenged = null;
            if (!result.failed) sawSuccess = true;
            if (result.listings.length > best.listings.length) best = result;
            if (best.listings.length >= healthyPageSize) return best;
        }

        // Every connection was challenged: report it as temporarily unavailable.
        if (!best.listings.length && challenged) return challenged;

        // Nothing came back at all: report it as a collection problem rather
        // than an empty local area, so the run log stays accurate.
        if (!best.listings.length && !sawSuccess) {
            return { listings: [], pageCursor: null, challenged: false, failed: true };
        }

        return best;
    }

    /** Collect any catalog page (search, category, seller) by URL. */
    async collectCatalogPage(url: string, referer: string = BASE): Promise<SearchResult> {
        const result = await this.fetchUrl(url, referer);
        if (result.challenged) {
            return { listings: [], pageCursor: null, challenged: true, failed: false };
        }
        if (!result.ok) {
            return { listings: [], pageCursor: null, challenged: false, failed: true };
        }

        const nextData = extractNextData(result.body);
        const fromPayload = collectCatalogTiles(nextData);
        if (fromPayload.tiles.length) {
            return { listings: fromPayload.tiles, pageCursor: fromPayload.pageCursor, challenged: false, failed: false };
        }

        // Layered fallback: tiles rendered directly in the document
        const fromHtml = collectTilesFromHtml(result.body);
        return { listings: fromHtml, pageCursor: null, challenged: false, failed: false };
    }

    /** Fetch the full structured record for one listing. */
    async getListingDetail(listingId: string): Promise<Record<string, unknown> | null> {
        const data = await this.postGraphql<{ listing?: Record<string, unknown> }>(LISTING_DETAIL_QUERY, { listingId });
        const listing = asObject(data?.listing);
        return listing ?? null;
    }

    /** Fetch a seller's active inventory. */
    async getSellerListings(sellerId: string, limit: number): Promise<SellerListingsResult> {
        const data = await this.postGraphql<{ userListings?: Record<string, unknown> }>(SELLER_LISTINGS_QUERY, {
            userId: String(sellerId),
            limit: Math.max(1, Math.min(limit, 500)),
        });
        const container = asObject(data?.userListings);
        if (!container) return { listings: [], pageCursor: null, failed: true };
        const listings = asArray(container.listings)
            .map((item) => asObject(item))
            .filter((item): item is Record<string, unknown> => Boolean(item));
        return { listings, pageCursor: toText(container.pageCursor), failed: false };
    }

    /**
     * Resolve a US ZIP code into its city/state (and center point).
     * Returns null when the area cannot be confirmed — callers degrade
     * gracefully and still search the requested area.
     */
    async resolveLocation(zipCode: string): Promise<ResolvedLocation | null> {
        const data = await this.postGraphql<{ geocodeLocation?: { location?: Record<string, unknown> } }>(
            GEOCODE_QUERY,
            { input: { zipcode: zipCode } },
        );
        const location = asObject(data?.geocodeLocation?.location);
        if (!location) return null;
        const latitude = typeof location.latitude === 'number' ? location.latitude : null;
        const longitude = typeof location.longitude === 'number' ? location.longitude : null;
        // An unknown ZIP resolves to nulls with a 0/0 center — treat as unresolved.
        if (latitude === null || longitude === null || (latitude === 0 && longitude === 0)) return null;
        return {
            city: toText(location.city),
            state: toText(location.state),
            zipCode: toText(location.zipCode),
            latitude,
            longitude,
        };
    }

    /** Fetch a seller's public profile summary. */
    async getSellerProfile(sellerId: string): Promise<Record<string, unknown> | null> {
        const numeric = Number.parseInt(String(sellerId), 10);
        if (!Number.isFinite(numeric)) return null;
        const data = await this.postGraphql<{ publicProfile?: Record<string, unknown> }>(SELLER_PROFILE_QUERY, {
            userId: numeric,
        });
        return asObject(data?.publicProfile) ?? null;
    }
}
