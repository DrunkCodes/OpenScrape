/**
 * Kijiji collection core — structured catalog intelligence with session
 * reuse, rotating residential egress, and layered fallbacks. Raw network
 * errors NEVER escape this module; callers present sanitized, user-facing
 * messages only (see safeLog.ts).
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import { safeErrorMessage } from './safeLog.js';

/** A node in the category taxonomy: numeric id, human-readable path, leaf flag. */
export interface CategoryNode {
    id: string;
    path: string;
    isLeaf: boolean;
}

const BASE = 'https://www.kijiji.ca';
const CATALOG_ENDPOINT = `${BASE}/anvil/api`;

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

/* ── Structured catalog operations ──────────────────────────────────────── */

const SEARCH_PAGE_QUERY = `query GetOrganicListings($input: SearchResultsInput!, $pagination: PaginationInputV2!) {
  searchResultsPageUpdate(input: $input) {
    results {
      mainListings(pagination: $pagination) {
        id
        title
        description
        imageCount
        imageUrls
        categoryId
        url
        activationDate
        sortingDate
        adSource
        location { id name address distance nearestIntersection }
        price { type ... on StandardAmountPrice { amount originalAmount } }
        attributes { all { canonicalName canonicalValues } }
        flags { categorySpecificBadge priceDrop showcase topAd highlight shippedBySeller }
        posterInfo { posterId rating sellerType verified }
      }
    }
  }
}`;

const LISTING_QUERY = `query GetListing($listingId: ID!, $trackView: Boolean, $isExternalId: Boolean) {
  listing(id: $listingId, isExternalId: $isExternalId, trackView: $trackView) {
    activationDate
    adSource
    attributes { all { canonicalName canonicalValues values name } }
    categoryId
    description
    flags { categorySpecificBadge highlight topAd priceDrop showcase shippedBySeller }
    id
    imageUrls
    location { id name address distance nearestIntersection }
    posterInfo { posterId sellerType websiteUrl verified }
    price { type ... on StandardAmountPrice { amount currency originalAmount } }
    sortingDate
    title
    type
    url
    metrics { views replies }
    status
    endDate
  }
}`;

const PROFILE_QUERY = `query GetProfile($profileId: ID!) {
  profile(id: $profileId) {
    id
    name
    numberOfListings
    userType
    profilePath
    memberSince
    ... on StandardProfileV2 { imageUrl verified }
  }
}`;

const PROFILE_LISTINGS_QUERY = `query GetPosterOtherAds($sort: ProfileSortInput!, $pagination: PaginationInputV2!, $profileId: ID!) {
  profile(id: $profileId) {
    id
    name
    listings(sort: $sort, pagination: $pagination) {
      title
      adSource
      categoryId
      imageUrls
      id
      url
      location { id name }
      price { type ... on StandardAmountPrice { amount } }
    }
  }
}`;

const LOCATION_CONTROLS_QUERY = `query SearchResultsPage($by: SearchResultsPageInputBy!, $pagination: PaginationInputV2!) {
  searchResultsPage(by: $by, pagination: $pagination) {
    controls {
      filtering {
        name
        filters { type name ... on AttributeFilter { values { label value parentValue totalResults } } }
      }
    }
  }
}`;

const MENUS_QUERY = `query GetMenuPrefetch($locationId: Int!, $categoryId: Int, $locale: String, $depth: Int, $hints: [Hints]) {
  menuPrefetch(locationId: $locationId, categoryId: $categoryId, locale: $locale, depth: $depth, hints: $hints) {
    id
    categoryName
    isLeaf
    seoUrl
    children { id categoryName isLeaf seoUrl children { id categoryName isLeaf seoUrl children { id categoryName isLeaf seoUrl } } }
  }
}`;

const REVIEW_SUMMARY_QUERY = `query GetReviewSummary($userId: Int!) {
  reviewSummary(userId: $userId) { sumScore totalReviews }
}`;

const BY_URL_QUERY = `query GetSearchResultsPageByUrl($searchResultsByUrlInput: SearchResultsByUrlInput!, $pagination: PaginationInputV2!) {
  searchResultsPageByUrl(input: $searchResultsByUrlInput) {
    pagination { totalCount }
    searchQuery { seoUrl keywords }
    results {
      topListings { id title url imageUrls categoryId adSource activationDate location { id name address } price { type ... on StandardAmountPrice { amount originalAmount } } attributes { all { canonicalName canonicalValues } } flags { priceDrop showcase topAd highlight } posterInfo { posterId sellerType verified } }
      mainListings(pagination: $pagination) { id title url imageUrls categoryId adSource activationDate sortingDate location { id name address } price { type ... on StandardAmountPrice { amount originalAmount } } attributes { all { canonicalName canonicalValues } } flags { priceDrop showcase topAd highlight } posterInfo { posterId sellerType verified } }
    }
  }
}`;

/* ── Errors ─────────────────────────────────────────────────────────────── */

/** The only error shape that crosses this module boundary. */
export class KijijiClientError extends Error {
    constructor(
        public readonly safeMessage: string,
        public readonly kind: 'not_found' | 'busy' | 'blocked' | 'unavailable' | 'network',
    ) {
        super(safeMessage);
        this.name = 'KijijiClientError';
    }
}

function toClientError(err: unknown): KijijiClientError {
    return new KijijiClientError(safeErrorMessage(err), 'network');
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

async function withRetry<T>(
    fn: () => Promise<T>,
    attempts = 3,
    baseDelayMs = 700,
): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
        try {
            return await fn();
        } catch (err) {
            lastErr = err;
            const kind = err instanceof KijijiClientError ? err.kind : 'network';
            if (kind === 'not_found' || i === attempts - 1) break;
            await sleep(baseDelayMs * 2 ** i + Math.random() * 400);
        }
    }
    throw lastErr instanceof KijijiClientError ? lastErr : toClientError(lastErr);
}

/* ── Client options ─────────────────────────────────────────────────────── */

export interface KijijiClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface SearchResult {
    listings: Record<string, unknown>[];
    moreAvailable: boolean;
}

export interface CatalogSearchParams {
    keywords?: string;
    categoryId?: string;
    locationId?: string;
    area?: { latitude: number; longitude: number; radiusKm: number } | null;
    minPrice?: number | null;
    maxPrice?: number | null;
    priceType?: string | null;
    soldByOwner?: boolean;
    soldByDealer?: boolean;
    withImage?: boolean;
    sortBy?: string | null;
    limit: number;
    offset: number;
}

/** A node in the location taxonomy: numeric id, label, parent id. */
export interface LocationNode {
    id: string;
    label: string;
    parentId: string | null;
}

/** Sort orders supported by the structured catalog (MATCH = source default). */
const SORT_MAP: Record<string, { by: string; direction: string } | undefined> = {
    relevance: undefined,
    newest: { by: 'DATE', direction: 'DESC' },
    price_low_to_high: { by: 'PRICE', direction: 'ASC' },
    price_high_to_low: { by: 'PRICE', direction: 'DESC' },
};

function parseSetCookies(raw: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const cookie of raw) {
        const first = cookie.split(';')[0]?.trim() ?? '';
        const eq = first.indexOf('=');
        if (eq > 0) out[first.slice(0, eq)] = first.slice(eq + 1);
    }
    return out;
}

export class KijijiClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;
    private proxyAgent: ProxyAgent | null = null;
    private proxyAgentUrl: string | null = null;
    private categoryTree: Array<{ id: string; path: string; isLeaf: boolean }> | null = null;
    private locationChildren = new Map<string, LocationNode[]>();

    constructor(opts: KijijiClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private async dispatcher(): Promise<ProxyAgent | undefined> {
        const url = await this.getProxyUrl().catch(() => undefined);
        if (!url) return undefined;
        if (!this.proxyAgent || this.proxyAgentUrl !== url) {
            this.proxyAgent = new ProxyAgent({ uri: url, requestTls: { rejectUnauthorized: false } });
            this.proxyAgentUrl = url;
        }
        return this.proxyAgent;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
        const cookieStr = Object.entries(this.cookies)
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
        return {
            'User-Agent': this.pickBrowser(),
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept-Encoding': 'gzip, deflate, br',
            Connection: 'keep-alive',
            'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            ...(cookieStr ? { Cookie: cookieStr } : {}),
            ...extra,
        };
    }

    /** Low-level catalog POST. Never throws raw network errors upward. */
    private async catalogPost(
        operationName: string,
        query: string,
        variables: Record<string, unknown>,
    ): Promise<Record<string, unknown>> {
        const dispatcher = await this.dispatcher();
        const res = await undiciFetch(CATALOG_ENDPOINT, {
            dispatcher,
            method: 'POST',
            headers: this.buildHeaders({
                Accept: '*/*',
                'Content-Type': 'application/json',
                Origin: BASE,
                Referer: `${BASE}/`,
                'Apollo-Require-Preflight': 'true',
            }),
            body: JSON.stringify({ operationName, query, variables }),
        } as Parameters<typeof undiciFetch>[1]);

        const setCookie = res.headers.getSetCookie?.() ?? [];
        Object.assign(this.cookies, parseSetCookies(setCookie));

        if (res.status === 404) {
            throw new KijijiClientError('The requested item could not be found.', 'not_found');
        }
        if (res.status === 429) {
            throw new KijijiClientError('Temporarily rate limited. Retrying…', 'busy');
        }
        if (res.status === 403 || res.status === 503) {
            throw new KijijiClientError('Access was limited. Try again with a residential proxy.', 'blocked');
        }
        if (!res.ok) {
            throw new KijijiClientError('The source is temporarily unavailable.', 'unavailable');
        }

        const text = await res.text();
        try {
            const json = JSON.parse(text) as Record<string, unknown>;
            const errors = json.errors as Array<{ message?: string }> | undefined;
            if (errors?.length) {
                const msg = String(errors[0]?.message ?? '');
                if (/not found|could not be found/i.test(msg)) {
                    throw new KijijiClientError('The requested item could not be found.', 'not_found');
                }
                if (/Response code 400/i.test(msg)) {
                    throw new KijijiClientError('The source rejected this search. Try adjusting filters.', 'unavailable');
                }
                throw new KijijiClientError('The source is temporarily unavailable.', 'unavailable');
            }
            return json;
        } catch (err) {
            if (err instanceof KijijiClientError) throw err;
            throw new KijijiClientError('Unexpected catalog response.', 'unavailable');
        }
    }

    /** Warm up: establish a session before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        try {
            const dispatcher = await this.dispatcher();
            const res = await undiciFetch(`${BASE}/`, {
                dispatcher,
                headers: this.buildHeaders({
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Upgrade-Insecure-Requests': '1',
                }),
            } as Parameters<typeof undiciFetch>[1]);
            const setCookie = res.headers.getSetCookie?.() ?? [];
            Object.assign(this.cookies, parseSetCookies(setCookie));
            // Drain so the connection can be reused
            await res.text();
            this.log('Session ready');
            this.warmedUp = true;
        } catch {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    private extractListings(payload: Record<string, unknown>): Record<string, unknown>[] {
        const data = payload.data as Record<string, unknown> | undefined;
        const upd = data?.searchResultsPageUpdate as Record<string, unknown> | undefined;
        const results = upd?.results as Record<string, unknown> | undefined;
        const main = results?.mainListings;
        if (Array.isArray(main)) return main as Record<string, unknown>[];
        return [];
    }

    private extractByUrlListings(payload: Record<string, unknown>): { listings: Record<string, unknown>[]; totalCount: number | null } {
        const data = payload.data as Record<string, unknown> | undefined;
        const page = data?.searchResultsPageByUrl as Record<string, unknown> | undefined;
        const results = page?.results as Record<string, unknown> | undefined;
        const main = results?.mainListings;
        const top = results?.topListings;
        const pagination = page?.pagination as Record<string, unknown> | undefined;
        const listings = [
            ...(Array.isArray(top) ? (top as Record<string, unknown>[]) : []),
            ...(Array.isArray(main) ? (main as Record<string, unknown>[]) : []),
        ];
        const totalCount = typeof pagination?.totalCount === 'number' ? pagination.totalCount : null;
        return { listings, totalCount };
    }

    /** Keyword search with optional resale filters; offset-paginated. */
    async searchListings(params: CatalogSearchParams): Promise<SearchResult & { totalCount: number | null }> {
        const location: Record<string, unknown> = { id: params.locationId && params.locationId !== '' ? params.locationId : '0' };
        if (params.area && params.area.radiusKm > 0) {
            location.area = {
                latitude: params.area.latitude,
                longitude: params.area.longitude,
                radius: params.area.radiusKm,
            };
        }
        const sq: Record<string, unknown> = {
            keywords: params.keywords ?? '',
            categoryId: params.categoryId && params.categoryId !== '' ? params.categoryId : '0',
            location,
            attributeFilters: [],
            rangeFilters: [],
            dateRangeFilters: [],
        };

        const attributeFilters: Array<Record<string, unknown>> = [];
        if (params.soldByOwner) attributeFilters.push({ filterName: 'forsaleby', values: ['ownr'] });
        if (params.soldByDealer) attributeFilters.push({ filterName: 'forsaleby', values: ['delr'] });
        if (attributeFilters.length) sq.attributeFilters = attributeFilters;

        if ((params.minPrice != null && params.minPrice > 0) || (params.maxPrice != null && params.maxPrice > 0)) {
            sq.rangeFilters = [{
                filterName: 'price',
                minValue: params.minPrice != null ? Math.round(params.minPrice * 100) : undefined,
                maxValue: params.maxPrice != null ? Math.round(params.maxPrice * 100) : undefined,
            }];
        }
        if (params.priceType) {
            const map: Record<string, string> = {
                fixed: 'FIXED',
                contact: 'CONTACT',
                give_away: 'GIVE_AWAY',
                swap_trade: 'SWAP_TRADE',
            };
            sq.priceType = map[params.priceType] ?? undefined;
            if (sq.priceType === undefined) delete sq.priceType;
        }
        if (params.withImage) sq.additionalFlagFilters = ['IMAGES'];

        const pagination = { limit: params.limit, offset: params.offset };
        const sorting = params.sortBy ? SORT_MAP[params.sortBy] : undefined;
        const payload = await withRetry(() =>
            this.catalogPost('GetOrganicListings', SEARCH_PAGE_QUERY, { input: { pagination, searchQuery: sq, ...(sorting ? { sorting } : {}) }, pagination }),
        );
        const listings = this.extractListings(payload);
        return { listings, moreAvailable: listings.length >= params.limit, totalCount: null };
    }

    /**
     * Fetch the location subtree below a given location id (0 = all of
     * Canada: provinces → regions → cities). Results are cached per id.
     */
    async getLocationChildren(locationId = 0): Promise<LocationNode[]> {
        const key = String(locationId);
        const cached = this.locationChildren.get(key);
        if (cached) return cached;
        const payload = await withRetry(() =>
            this.catalogPost('SearchResultsPage', LOCATION_CONTROLS_QUERY, {
                by: { query: { keywords: '', categoryId: 0, location: { id: Number(locationId) } } },
                pagination: { limit: 0, offset: 0 },
            }),
        );
        const data = payload.data as Record<string, unknown> | undefined;
        const page = data?.searchResultsPage as Record<string, unknown> | undefined;
        const controls = page?.controls as Record<string, unknown> | undefined;
        const groups = Array.isArray(controls?.filtering) ? (controls!.filtering as Record<string, unknown>[]) : [];
        const locGroup = groups.find((g) => g.name === 'locationSelection');
        const filters = Array.isArray(locGroup?.filters) ? (locGroup!.filters as Record<string, unknown>[]) : [];
        const locFilter = filters.find((f) => f.name === 'location');
        const values = Array.isArray(locFilter?.values) ? (locFilter!.values as Record<string, unknown>[]) : [];
        const nodes: LocationNode[] = values
            .filter((v) => v && typeof v === 'object' && v.value != null && v.label != null)
            .map((v) => ({
                id: String(v.value),
                label: String(v.label),
                parentId: v.parentValue == null ? null : String(v.parentValue),
            }));
        this.locationChildren.set(key, nodes);
        return nodes;
    }

    /**
     * Resolve free-text locations (province/region/city names) or numeric ids
     * to catalog location ids by walking the taxonomy top-down. Whole-word
     * matching at every tier; the deepest full match wins (e.g. "City of
     * Toronto" → the city under "Toronto (GTA)"). Provinces are always
     * expanded so names that only exist deeper stay reachable. Unknown text
     * yields no ids → caller searches Canada-wide.
     */
    async resolveLocations(inputs: string[]): Promise<string[]> {
        const resolved = new Set<string>();
        const pendingText: string[] = [];
        for (const raw of inputs) {
            const value = raw.trim();
            if (!value) continue;
            if (/^\d+$/.test(value)) {
                resolved.add(value);
            } else {
                pendingText.push(value);
            }
        }

        const normalize = (text: string): string =>
            text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

        for (const text of pendingText) {
            const needle = normalize(text);
            if (!needle) continue;
            const wordRes = needle
                .split(' ')
                .filter((w) => /[a-z0-9]/.test(w))
                .map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`));
            const isMatch = (node: LocationNode): boolean => {
                const label = normalize(node.label);
                if (!wordRes.length) return label === needle;
                return wordRes.every((re) => re.test(label));
            };

            // Breadth-first walk. Level 1 (provinces) is always expanded so
            // region names like "London" stay reachable; below that, only
            // full matches are descended into, plus PARTIAL word matches
            // (e.g. "Toronto (GTA)" guides "City of Toronto" to its tier)
            // until the first full match. Unmatchable text dies after a
            // couple of fetches instead of scanning the whole tree.
            const FETCH_BUDGET = 60;
            const hasPartialMatch = (node: LocationNode): boolean => {
                const label = normalize(node.label);
                return wordRes.some((re) => re.test(label));
            };
            let fetches = 0;
            let frontier: LocationNode[] = [{ id: '0', label: 'Canada', parentId: null }];
            let deepest: LocationNode | null = null;
            const visited = new Set<string>(['0']);
            let guard = 0;
            while (frontier.length && guard < 5 && fetches < FETCH_BUDGET) {
                guard += 1;
                const next: LocationNode[] = [];
                for (const node of frontier) {
                    if (fetches >= FETCH_BUDGET) break;
                    const isRoot = node.id === '0';
                    const full = !isRoot && isMatch(node);
                    const partial = !isRoot && !full && hasPartialMatch(node);
                    // Levels 1–2 are blind while nothing has matched (Canada →
                    // provinces is cheap, and region names like "Toronto (GTA)"
                    // live beneath provinces that share no words); from tier 3
                    // on, only full or partial matches expand.
                    const expand = isRoot || full || partial || (deepest === null && guard <= 2);
                    if (!expand) continue;
                    fetches += 1;
                    const children = await this.getLocationChildren(Number(node.id)).catch(() => [] as LocationNode[]);
                    for (const child of children) {
                        if (visited.has(child.id)) continue;
                        visited.add(child.id);
                        if (isMatch(child)) {
                            deepest = child;
                            next.push(child);
                        } else if (deepest === null && (guard === 1 || hasPartialMatch(child))) {
                            next.push(child);
                        }
                    }
                }
                frontier = next;
            }
            if (deepest) resolved.add(deepest.id);
        }
        return [...resolved];
    }

    /**
     * Fetch the category tree rooted at Buy & Sell (id 10) — the subtree this
     * marketplace's resale inventory lives in. Results are cached per run.
     */
    async getCategoryTree(): Promise<Array<{ id: string; path: string; isLeaf: boolean }>> {
        if (this.categoryTree) return this.categoryTree;
        const payload = await withRetry(() =>
            this.catalogPost('GetMenuPrefetch', MENUS_QUERY, { locationId: 0, categoryId: 10, locale: 'en_CA', depth: 3 }),
        );
        const data = payload.data as Record<string, unknown> | undefined;
        const menus = data?.menuPrefetch;
        const nodes: Array<{ id: string; path: string; isLeaf: boolean }> = [];
        const walk = (node: unknown, trail: string[]) => {
            const rec = node && typeof node === 'object' ? (node as Record<string, unknown>) : null;
            if (!rec) return;
            const name = typeof rec.categoryName === 'string' ? rec.categoryName : null;
            if (!name) return;
            const path = [...trail, name].join(' > ');
            if (typeof rec.id === 'number' || typeof rec.id === 'string') {
                nodes.push({ id: String(rec.id), path, isLeaf: rec.isLeaf === true });
            }
            const children = Array.isArray(rec.children) ? rec.children : [];
            for (const child of children) walk(child, [...trail, name]);
        };
        if (Array.isArray(menus)) for (const m of menus) walk(m, []);
        else walk(menus, []);
        this.categoryTree = nodes;
        return nodes;
    }

    /**
     * Resolve free-text categories (or numeric ids) to catalog category ids.
     * "women's jackets", "WOMENS", "274", "men" all resolve; unknown text
     * returns an empty list so the caller can proceed unscoped.
     */
    async resolveCategories(inputs: string[]): Promise<string[]> {
        const resolved = new Set<string>();
        const pendingText: string[] = [];
        for (const raw of inputs) {
            const value = raw.trim();
            if (!value) continue;
            if (/^\d+$/.test(value)) {
                resolved.add(value);
            } else {
                pendingText.push(value.toLowerCase());
            }
        }
        if (pendingText.length) {
            const tree = await this.getCategoryTree();
            for (const text of pendingText) {
                const needle = text.replace(/[^a-z0-9'& ]/g, ' ').replace(/\s+/g, ' ').trim();
                if (!needle) continue;
                // Whole-word matching so "men's" does not also hit "Women's"
                // ("wome|men's|") or "men" hit "wome|men|". Symbol-only words
                // ("&") carry no word boundary and are ignored.
                const wordRes = needle
                    .split(' ')
                    .filter((w) => /[a-z0-9]/.test(w))
                    .map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`));
                let best: CategoryNode | null = null;
                for (const node of tree) {
                    const pathLower = node.path.toLowerCase();
                    if (pathLower === needle) { best = node; break; }
                    const fuzzy = wordRes.length
                        ? wordRes.every((re) => re.test(pathLower))
                        : pathLower.includes(needle);
                    if (fuzzy && (!best || node.path.length > best.path.length)) {
                        // Prefer the most specific (deepest) fuzzy match
                        best = node;
                    }
                }
                if (best) resolved.add(best.id);
            }
        }
        return [...resolved];
    }

    /** Structured catalog page by URL (search, category, seller, listing URLs). */
    async fetchCatalogPageByUrl(url: string, limit: number, offset: number): Promise<{ listings: Record<string, unknown>[]; totalCount: number | null }> {
        const payload = await withRetry(() =>
            this.catalogPost('GetSearchResultsPageByUrl', BY_URL_QUERY, {
                searchResultsByUrlInput: { url, pagination: { limit, offset } },
                pagination: { limit, offset },
            }),
        );
        return this.extractByUrlListings(payload);
    }

    /** Full listing record by native id (or pulled from a listing URL). */
    async getListingDetail(identifier: string): Promise<Record<string, unknown> | null> {
        try {
            const payload = await withRetry(() =>
                this.catalogPost('GetListing', LISTING_QUERY, { listingId: identifier, trackView: false, isExternalId: false }),
            );
            const data = payload.data as Record<string, unknown> | undefined;
            return (data?.listing as Record<string, unknown>) ?? null;
        } catch (err) {
            if (err instanceof KijijiClientError && err.kind === 'not_found') return null;
            throw err;
        }
    }

    /** Seller identity + stats. Returns null when the seller does not exist. */
    async getSellerProfile(sellerId: string): Promise<Record<string, unknown> | null> {
        try {
            const payload = await withRetry(() =>
                this.catalogPost('GetProfile', PROFILE_QUERY, { profileId: sellerId }),
            );
            const data = payload.data as Record<string, unknown> | undefined;
            return (data?.profile as Record<string, unknown>) ?? null;
        } catch (err) {
            if (err instanceof KijijiClientError && err.kind === 'not_found') return null;
            throw err;
        }
    }

    /** Seller review summary (rating + count). Optional context. */
    async getSellerReviews(sellerId: string): Promise<Record<string, unknown> | null> {
        const idNumber = Number.parseInt(sellerId, 10);
        if (!Number.isFinite(idNumber)) return null;
        try {
            const payload = await withRetry(() =>
                this.catalogPost('GetReviewSummary', REVIEW_SUMMARY_QUERY, { userId: idNumber }),
            );
            const data = payload.data as Record<string, unknown> | undefined;
            return (data?.reviewSummary as Record<string, unknown>) ?? null;
        } catch {
            return null;
        }
    }

    /** Seller's active listings (closet inventory), sort + offset paginated. */
    async getSellerListings(sellerId: string, limit: number, offset: number, sortBy = 'DATE', direction = 'DESC'): Promise<Record<string, unknown>[]> {
        const payload = await withRetry(() =>
            this.catalogPost('GetPosterOtherAds', PROFILE_LISTINGS_QUERY, {
                profileId: sellerId,
                sort: { by: sortBy, direction },
                pagination: { limit, offset },
            }),
        );
        const data = payload.data as Record<string, unknown> | undefined;
        const profile = data?.profile as Record<string, unknown> | undefined;
        const listings = profile?.listings;
        return Array.isArray(listings) ? (listings as Record<string, unknown>[]) : [];
    }

    /** Extract a listing id from a listing URL or bare id. */
    static extractListingId(urlOrId: string): string | null {
        const trimmed = urlOrId.trim();
        if (/^\d{6,}$/.test(trimmed)) return trimmed;
        const m = trimmed.match(/\/(\d{6,})(?:[/?#]|$)/);
        return m ? m[1] : null;
    }

    /** Extract a seller id from a profile URL or bare id. */
    static extractSellerId(urlOrId: string): string | null {
        const trimmed = urlOrId.trim();
        if (/^\d{5,}$/.test(trimmed)) return trimmed;
        const m = trimmed.match(/\/(?:o-profile\/)?(\d{5,})(?:[/?#]|$)/);
        return m ? m[1] : null;
    }

    /**
     * Page-state fallback: some catalog pages embed their payload in the
     * document. Extracts listing-like objects from the embedded state.
     */
    async getStateListings(url: string): Promise<Record<string, unknown>[]> {
        try {
            const dispatcher = await this.dispatcher();
            const res = await undiciFetch(url, {
                dispatcher,
                headers: this.buildHeaders({
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Upgrade-Insecure-Requests': '1',
                }),
            } as Parameters<typeof undiciFetch>[1]);
            if (!res.ok) return [];
            const html = await res.text();
            return extractListingObjectsFromHtml(html);
        } catch {
            return [];
        }
    }
}

/* ── Embedded-state extraction (shared helpers) ─────────────────────────── */

/** Extract the embedded page-state JSON, string-aware (braces inside strings are safe). */
export function extractEmbeddedJson(html: string, marker: string): Record<string, unknown> | null {
    const idx = html.indexOf(marker);
    if (idx < 0) return null;
    const start = idx + marker.length;
    let depth = 0;
    let end = -1;
    let inStr = false;
    let esc = false;
    for (let i = start; i < html.length; i++) {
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
            if (depth === 0) { end = i + 1; break; }
        }
    }
    if (end <= start) return null;
    try {
        return JSON.parse(html.slice(start, end)) as Record<string, unknown>;
    } catch {
        return null;
    }
}

/** Walk a JSON object and collect the first arrays whose items look like listings. */
export function extractListingObjectsFromHtml(html: string): Record<string, unknown>[] {
    for (const marker of ['window.__data=', '__NEXT_DATA__">']) {
        const state = extractEmbeddedJson(html, marker);
        if (!state) continue;
        const found = findListingArrays(state, 0);
        if (found.length) return found;
    }
    // Structured product summaries as a last resort
    return extractFromJsonLd(html);
}

function findListingArrays(node: unknown, depth: number): Record<string, unknown>[] {
    if (depth > 6 || !node || typeof node !== 'object') return [];
    if (Array.isArray(node)) {
        const items = node.filter(
            (x) => x && typeof x === 'object' && ('title' in (x as object) || 'adId' in (x as object) || 'listingId' in (x as object))
                && ('price' in (x as object) || 'url' in (x as object) || 'imageUrls' in (x as object)),
        ) as Record<string, unknown>[];
        if (items.length >= 2) return items;
        return [];
    }
    const rec = node as Record<string, unknown>;
    for (const key of ['mainListings', 'ads', 'listings', 'results']) {
        const v = rec[key];
        if (v !== undefined) {
            const found = findListingArrays(v, depth + 1);
            if (found.length) return found;
        }
    }
    for (const v of Object.values(rec)) {
        if (v && typeof v === 'object') {
            const found = findListingArrays(v, depth + 1);
            if (found.length) return found;
        }
    }
    return [];
}

function extractFromJsonLd(html: string): Record<string, unknown>[] {
    const $ = cheerio.load(html);
    const out: Record<string, unknown>[] = [];
    $('script[type="application/ld+json"]').each(function (this: unknown, _: number, el: AnyNode) {
        try {
            const data = JSON.parse($(el).html() ?? '') as Record<string, unknown>;
            if (data['@type'] === 'Product' || data['@type'] === 'ItemList') out.push(data);
        } catch { /* skip malformed blocks */ }
    });
    return out;
}
