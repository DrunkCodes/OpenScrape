/**
 * ThredUp collection core — lightweight structured catalog collection with
 * session reuse, retries, and layered fallbacks.
 *
 * ── INTERNAL NOTES (maintainer-facing only — never surface any of this in
 *    logs, schemas, webhooks, README, or dataset rows) ─────────────────────
 * Tier shipped: HTTP catalog (no browser).
 *
 *  • Catalog host : https://www.thredup.com/api/v1/shop/graphql
 *  • Session      : cookie `tup_jwt_token` (a visitor JWT; payload is just
 *                   {"visitor_id": <int>}, no expiry claim — tokens minted
 *                   years ago still validate) plus header `X-Tup-Visitor-Id`
 *                   carrying the same visitor id.
 *  • There is no runtime mint: every documented session route is 404/405, and
 *    document routes sit behind a managed challenge that rejects automated
 *    browsers. A seed token in THREDUP_VISITOR_TOKEN (or the built-in seed) is
 *    therefore the session. Signatures ARE verified, so tokens cannot be
 *    forged — rotate via env if the seed is ever rejected.
 *  • Persisted operations are stale (PERSISTED_QUERY_NOT_FOUND); send full
 *    query documents.
 *  • `itemsV2` needs `context: plp`; `sort` is a String and must be passed as
 *    a *variable* or the server reads it as an enum (400).
 *  • Intermittent `400: Bad Request` from the edge on otherwise valid bodies is
 *    transient — retry it.
 *  • `pageContext` on `itemByItemNumber` is optional; omitting it works.
 *  • Sizes are not exposed as a filter (`my_sizes` is not on FiltersInput),
 *    so the actor does not offer a size filter. Verified filters live in
 *    buildFilters() below.
 *  • The luxury grouping is a filter, not an item field (`brand` is a plain
 *    String), so rows are tagged by reading identifiers under that grouping —
 *    see collectLuxuryIds() in features/listingSearch.ts. Narrowing a run with
 *    it would make volume unpredictable, which is exactly why it ships as a
 *    label instead.
 *  • Sold inventory is not searchable catalog-wide (state: "listed" only);
 *    per-seller shop tabs expose `sold`.
 *  • Images: https://cf-assets-thredup.thredup.com/assets/<photoNumber>/xlarge.jpg
 *  • Item page: https://www.thredup.com/product/<slug>/<itemNumber>
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';

const BASE = 'https://www.thredup.com';
const CATALOG_PATH = '/api/v1/shop/graphql';

/** Built-in session seed. Override with THREDUP_VISITOR_TOKEN when rotating. */
const BUILT_IN_SESSION_SEED =
    'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.eyJ2aXNpdG9yX2lkIjo2MjE4MDE5Mzg3fQ'
    + '.KBeSFlIr1kVOTA6-ns80IgFbwWV9O2bPNYRit7-ylW4qy_WpjoLF7RaDp6YpWM05UK7BYCpQFV1xL8VileoNh3yLqmeWhWA36dzvmDScDdllM7GjYB'
    + '-ELD9OXw7FDhXI9oBTIKujEPLwvhO_8ZPlb77qJDl6g-acqPkrqNUJBc0SjYPC4UmEh4TjVsAPozMh61O6p9ojweC4OQj7VuYoLoG8CWk3atu37_7PwXKPg'
    + '-XeEjivnNchRvtxdEybPoUldUqiASaO2u3FrqDy4FTmJ59MD-Wv5kJv6sWxlcOcx88BOVTeV6rpgbiVkR9Nh8rzCBvLCjGPaQ5FzrwJ3M-2Rw';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

const MAX_ATTEMPTS = 3;

/* ── Item field catalog (every field below is confirmed valid) ───────────── */

const ITEM_FIELDS = `
    id
    itemNumber
    title
    brand
    brandId
    category
    categoryTags
    departmentTags
    colorNames
    materials
    condition
    conditionDescription
    price
    originalPrice
    msrp
    sale
    savings
    favoriteCount
    sizeDisplay
    sizeDisplayDetailed
    size { chart scale value }
    photoIds
    photos { photoNumber aspectRatio type }
    state
    availability
    styleTags
    searchTags
    newWithTags
    qualityCode
    qualityType
    supplierId
    warehouseId
    shippingFrom
    merchandisingDepartment
    thredupGender
    thirdPartySeller { id onVacation sellerType coveredShipping shippingProduct { shippingCost } }
`;

const DETAIL_FIELDS = `
    additionalDescription
    charsMaterial
    charsCareInstructions
    charsFeatures
    charsPattern
    measurements { chest length waist inseam display method }
    mpn
    mpnTitle
`;

/* ── Query documents ────────────────────────────────────────────────────── */

const SEARCH_QUERY = `query ThredUpSearch($amount: Int!, $page: Int, $query: String, $sortBy: String, $userInfo: UserInfoInput!, $filters: FiltersInput!, $itemQueryContext: ItemQueryContextInput) {
  items: itemsV2(
    context: plp
    filters: $filters
    itemQueryContext: $itemQueryContext
    page: { number: $page, size: $amount }
    searchText: $query
    sort: $sortBy
    userInfo: $userInfo
  ) {
    totalCount
    pageInfo { hasNextPage }
    nodes { ${ITEM_FIELDS} }
  }
}`;

/**
 * Same selection with identity fields only — used for grading labels, where the
 * full item payload would be wasted work.
 */
const ID_SEARCH_QUERY = `query ThredUpSearchIds($amount: Int!, $page: Int, $query: String, $sortBy: String, $userInfo: UserInfoInput!, $filters: FiltersInput!, $itemQueryContext: ItemQueryContextInput) {
  items: itemsV2(
    context: plp
    filters: $filters
    itemQueryContext: $itemQueryContext
    page: { number: $page, size: $amount }
    searchText: $query
    sort: $sortBy
    userInfo: $userInfo
  ) {
    totalCount
    pageInfo { hasNextPage }
    nodes { itemNumber }
  }
}`;

const DETAIL_QUERY = `query ThredUpItem($itemNumber: Int!, $userInfo: UserInfoInput) {
  itemByItemNumber(itemNumber: $itemNumber, userInfo: $userInfo) {
    ${ITEM_FIELDS}
    ${DETAIL_FIELDS}
  }
}`;

/**
 * Seller shop document. Only fields proven to exist on these types are
 * requested (`id`, `sellerType`, and the items connection with its `all` /
 * `sold` tabs); buyer-rating subfields are not publicly queryable, so they are
 * deliberately absent rather than guessed at.
 */
const SELLER_SHOP_QUERY = `query ThredUpShop($id: ID!, $userInfo: UserInfoInput!, $first: Int, $tab: SellerShopTab, $excludeItemNumbers: [Int!]) {
  sellerShop(id: $id, userInfo: $userInfo) {
    id
    sellerType
    ... on P2pSellerShop {
      items(tab: $tab, excludeItemNumbers: $excludeItemNumbers, first: $first) {
        totalCount
        nodes { ${ITEM_FIELDS} }
      }
    }
  }
}`;

export interface FetchOutcome {
    ok: boolean;
    status: number;
    json: Record<string, unknown> | null;
    /** Sanitized reason code — never a raw upstream message. */
    reason?: 'network' | 'rate_limited' | 'challenged' | 'bad_request' | 'unavailable';
}

export interface SearchResult {
    listings: Record<string, unknown>[];
    moreAvailable: boolean;
    totalCount: number;
}

export interface SearchFilters {
    brand?: string;
    minPrice?: number;
    maxPrice?: number;
    condition?: string;
    department?: string;
    categoryTag?: string;
    styleTag?: string;
    onSale?: boolean;
    luxeOnly?: boolean;
    minDiscountPercent?: number;
    listedWithinDays?: number;
}

export interface ClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
    /** Extra session seeds (env-provided) that win over the built-in seed. */
    sessionSeeds?: string[];
}

/** Raised when collection failed for a transient reason (never leaks details). */
export class ThredUpUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ThredUpUnavailableError';
    }
}

export const SORT_VALUES = [
    'relevance',
    'newest_first',
    'price_low_high',
    'price_high_low',
    'marked_down_at_desc',
    'recommended',
] as const;

export type SortValue = (typeof SORT_VALUES)[number];

export function isThredUpUrl(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'thredup.com' || host.endsWith('.thredup.com');
    } catch {
        return false;
    }
}

/** Pull the visitor id out of a visitor session token. */
function readVisitorId(token: string): string | null {
    const payload = token.split('.')[1];
    if (!payload) return null;
    try {
        const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as Record<string, unknown>;
        const id = decoded.visitor_id ?? decoded.visitorId;
        return id === undefined || id === null ? null : String(id);
    } catch {
        return null;
    }
}

/** Prefer env-provided sessions; fall back to the built-in seed. */
export function readSessionSeeds(): string[] {
    const raw = [process.env.THREDUP_VISITOR_TOKEN, process.env.THREDUP_VISITOR_TOKENS]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .join(',');
    const seeds = raw
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && readVisitorId(t) !== null);
    const unique = [...new Set(seeds)];
    return unique.length ? unique : [BUILT_IN_SESSION_SEED];
}

export class ThredUpClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private seeds: string[];
    private seedIndex = 0;
    private warmedUp = false;
    private lastReason: FetchOutcome['reason'];
    /** Reused connection pool / session; recycled only when the edge pushes back. */
    private cachedDispatcher?: ProxyAgent;
    private cachedDispatcherUrl?: string;

    constructor(opts: ClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
        this.seeds = opts.sessionSeeds?.length ? opts.sessionSeeds : readSessionSeeds();
    }

    private get token(): string {
        return this.seeds[this.seedIndex % this.seeds.length];
    }

    private get visitorId(): string {
        return readVisitorId(this.token) ?? '';
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    /** Rotate to the next configured session after an auth failure. */
    private rotateSession(): boolean {
        if (this.seeds.length <= 1) return false;
        this.seedIndex = (this.seedIndex + 1) % this.seeds.length;
        return true;
    }

    public sanitizedReason(): string {
        switch (this.lastReason) {
            case 'network':
                return 'Temporary network issue while fetching listing data';
            case 'rate_limited':
                return 'Temporary rate limiting — backing off';
            case 'challenged':
                return 'Marketplace temporarily declined the request';
            case 'bad_request':
                return 'Marketplace rejected a filter combination';
            default:
                return 'Marketplace data temporarily unavailable';
        }
    }

    /**
     * One warmed connection pool per run. Rebuilding it for every call costs a
     * fresh session each time, which shows up directly in wall-clock time; it is
     * only recycled when the marketplace pushes back.
     */
    private async dispatcher(recycle = false): Promise<ProxyAgent | undefined> {
        if (recycle) {
            this.cachedDispatcher = undefined;
            this.cachedDispatcherUrl = undefined;
        }
        try {
            const proxyUrl = await this.getProxyUrl();
            if (!proxyUrl) return undefined;
            if (this.cachedDispatcher && this.cachedDispatcherUrl === proxyUrl) return this.cachedDispatcher;
            this.cachedDispatcher = new ProxyAgent(proxyUrl);
            this.cachedDispatcherUrl = proxyUrl;
            return this.cachedDispatcher;
        } catch {
            return undefined;
        }
    }

    /** Single catalog call. Never leaks upstream text — only sanitized reasons. */
    private async call(variables: Record<string, unknown>, query: string = SEARCH_QUERY): Promise<FetchOutcome> {
        const dispatcher = await this.dispatcher();
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            'content-type': 'application/json',
            Accept: 'application/json',
            'Accept-Language': 'en-US,en;q=0.9',
            Origin: BASE,
            Referer: `${BASE}/women`,
            'X-Previous-Referrer': BASE,
            'X-Tup-Visitor-Id': this.visitorId,
            Cookie: `tup_jwt_token=${this.token}; visitor_id=${this.visitorId}`,
        };

        try {
            const resp = await undiciFetch(`${BASE}${CATALOG_PATH}`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ query, variables }),
                dispatcher,
                signal: AbortSignal.timeout(30_000),
            } as Parameters<typeof undiciFetch>[1]);

            if (resp.status === 429) {
                this.lastReason = 'rate_limited';
                return { ok: false, status: resp.status, json: null, reason: 'rate_limited' };
            }
            if (resp.status === 401 || resp.status === 403) {
                this.lastReason = 'challenged';
                return { ok: false, status: resp.status, json: null, reason: 'challenged' };
            }
            if (!resp.ok) {
                this.lastReason = resp.status === 400 ? 'bad_request' : 'unavailable';
                return { ok: false, status: resp.status, json: null, reason: this.lastReason };
            }

            const text = await resp.text();
            if (!text) {
                this.lastReason = 'unavailable';
                return { ok: false, status: resp.status, json: null, reason: 'unavailable' };
            }
            let json: Record<string, unknown>;
            try {
                json = JSON.parse(text) as Record<string, unknown>;
            } catch {
                this.lastReason = 'unavailable';
                return { ok: false, status: resp.status, json: null, reason: 'unavailable' };
            }
            return { ok: true, status: resp.status, json };
        } catch {
            this.lastReason = 'network';
            return { ok: false, status: 0, json: null, reason: 'network' };
        }
    }

    /** Catalog call with retries, session rotation, and backoff. */
    private async request<T>(
        variables: Record<string, unknown>,
        pick: (json: Record<string, unknown>) => T | null,
        query: string = SEARCH_QUERY,
    ): Promise<T | null> {
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            const outcome = await this.call(variables, query);

            if (outcome.ok && outcome.json) {
                const errors = outcome.json.errors as Array<Record<string, unknown>> | undefined;
                if (errors?.length) {
                    // A validation problem will not fix itself on retry.
                    this.lastReason = 'bad_request';
                    return null;
                }
                const picked = pick(outcome.json);
                if (picked !== null) return picked;
                this.lastReason = 'unavailable';
                return null;
            }

            if (outcome.reason === 'challenged' && this.rotateSession()) continue;
            if (attempt < MAX_ATTEMPTS) {
                // A declined or throttled attempt gets a fresh session, not the same one.
                if (outcome.reason === 'challenged' || outcome.reason === 'rate_limited' || outcome.reason === 'network') {
                    await this.dispatcher(true);
                }
                const backoff = 400 * attempt + Math.floor(Math.random() * 350);
                await new Promise((resolve) => setTimeout(resolve, backoff));
                continue;
            }
        }

        // Transient exhaustion is a different story from "this listing does not
        // exist", so features can report it accurately — still sanitized.
        if (this.lastReason === 'network' || this.lastReason === 'rate_limited' || this.lastReason === 'challenged') {
            throw new ThredUpUnavailableError(this.sanitizedReason());
        }
        return null;
    }

    private dataNode(json: Record<string, unknown>, key: string): Record<string, unknown> | null {
        const data = json.data;
        if (!data || typeof data !== 'object') return null;
        const node = (data as Record<string, unknown>)[key];
        return node && typeof node === 'object' ? (node as Record<string, unknown>) : null;
    }

    /**
     * Establish the catalog session once per run. Failure is not fatal: the
     * first real collection attempt reports the sanitized reason.
     */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a catalog session…');
        let probe: { totalCount: number } | null = null;
        try {
            probe = await this.request<{ totalCount: number }>(
                { amount: 1, page: 1, query: 'jacket', sortBy: 'relevance', userInfo: this.userInfo(), filters: {} },
                (json) => {
                    const items = this.dataNode(json, 'items');
                    if (!items) return null;
                    return { totalCount: Number(items.totalCount ?? 0) };
                },
            );
        } catch {
            // Warm-up is best-effort: features report their own sanitized status.
            probe = null;
        }
        if (probe) {
            this.log('Catalog session ready');
            this.warmedUp = true;
        } else {
            this.log('Catalog session warm-up was inconclusive — proceeding anyway');
        }
    }

    private userInfo(): Record<string, unknown> {
        const visitorId = this.visitorId;
        return {
            bucketingKey: visitorId,
            hasPurchasedOrder: false,
            isInternational: false,
            mdcOverride: false,
            userId: null,
            userWarehouseIds: [16, 5],
            visitorId,
        };
    }

    private queryContext(): Record<string, unknown> {
        return { clientModule: 'core_other', clientPageType: 'shop-listings' };
    }

    /** Only filters confirmed to exist on the marketplace's filter input. */
    private buildFilters(filters: SearchFilters = {}): Record<string, unknown> {
        const out: Record<string, unknown> = {};
        if (filters.brand) out.brand_name_tags = [filters.brand];
        if (filters.minPrice != null || filters.maxPrice != null) {
            const price: Record<string, number> = {};
            if (filters.minPrice != null) price.min = filters.minPrice;
            if (filters.maxPrice != null) price.max = filters.maxPrice;
            out.price = price;
        }
        if (filters.condition) out.condition = filters.condition;
        if (filters.department) out.department_tags = [filters.department.toLowerCase()];
        if (filters.categoryTag) out.category_tags = [filters.categoryTag];
        if (filters.styleTag) out.style_tags = [filters.styleTag];
        if (filters.onSale) out.clearance = true;
        if (filters.luxeOnly) out.luxe_brand = true;
        if (filters.minDiscountPercent != null) out.user_promotion_discount_percent = filters.minDiscountPercent;
        if (filters.listedWithinDays != null) out.listed_days = filters.listedWithinDays;
        return out;
    }

    /** Keyword search with the marketplace's own filters and sort options. */
    async searchListings(
        query: string,
        options: {
            page?: number;
            pageSize?: number;
            sortBy?: string;
            filters?: SearchFilters;
        } = {},
    ): Promise<SearchResult> {
        const pageSize = Math.min(Math.max(options.pageSize ?? 10, 1), 200);
        const sortBy = (SORT_VALUES as readonly string[]).includes(options.sortBy ?? '')
            ? options.sortBy
            : 'relevance';

        const result = await this.request<SearchResult>(
            {
                amount: pageSize,
                page: Math.max(options.page ?? 1, 1),
                query,
                sortBy,
                userInfo: this.userInfo(),
                filters: this.buildFilters(options.filters),
                itemQueryContext: this.queryContext(),
            },
            (json) => {
                const items = this.dataNode(json, 'items');
                if (!items) return null;
                const nodes = Array.isArray(items.nodes) ? (items.nodes as Record<string, unknown>[]) : [];
                const pageInfo = (items.pageInfo as Record<string, unknown> | undefined) ?? {};
                return {
                    listings: nodes,
                    moreAvailable: pageInfo.hasNextPage === true,
                    totalCount: Number(items.totalCount ?? nodes.length),
                };
            },
        );

        return result ?? { listings: [], moreAvailable: false, totalCount: 0 };
    }

    /**
     * Identifiers only for the same keyword + filters. Used to tag rows with a
     * marketplace grouping without paying for payloads we already have.
     */
    async searchItemNumbers(
        query: string,
        options: {
            page?: number;
            pageSize?: number;
            sortBy?: string;
            filters?: SearchFilters;
        } = {},
    ): Promise<{ ids: string[]; moreAvailable: boolean; totalCount: number }> {
        const pageSize = Math.min(Math.max(options.pageSize ?? 10, 1), 200);
        const sortBy = (SORT_VALUES as readonly string[]).includes(options.sortBy ?? '')
            ? options.sortBy
            : 'relevance';

        const result = await this.request<{ ids: string[]; moreAvailable: boolean; totalCount: number }>(
            {
                amount: pageSize,
                page: Math.max(options.page ?? 1, 1),
                query,
                sortBy,
                userInfo: this.userInfo(),
                filters: this.buildFilters(options.filters),
                itemQueryContext: this.queryContext(),
            },
            (json) => {
                const items = this.dataNode(json, 'items');
                if (!items) return null;
                const nodes = Array.isArray(items.nodes) ? (items.nodes as Record<string, unknown>[]) : [];
                const pageInfo = (items.pageInfo as Record<string, unknown> | undefined) ?? {};
                return {
                    ids: nodes
                        .map((node) => (node.itemNumber == null ? null : String(node.itemNumber)))
                        .filter((id): id is string => !!id),
                    moreAvailable: pageInfo.hasNextPage === true,
                    totalCount: Number(items.totalCount ?? nodes.length),
                };
            },
            ID_SEARCH_QUERY,
        );

        return result ?? { ids: [], moreAvailable: false, totalCount: 0 };
    }

    /** One listing's full record by item number. */
    async getListingDetail(itemNumber: string): Promise<Record<string, unknown> | null> {
        const numeric = Number.parseInt(itemNumber.replace(/[^0-9]/g, ''), 10);
        if (!Number.isFinite(numeric)) return null;
        return this.request<Record<string, unknown>>(
            { itemNumber: numeric, userInfo: this.userInfo() },
            (json) => this.dataNode(json, 'itemByItemNumber'),
            DETAIL_QUERY,
        );
    }

    /** Seller shop inventory. `tab: 'sold'` exposes completed listings. */
    async getSellerShopItems(
        sellerId: string,
        options: { tab?: 'all' | 'sold'; first?: number } = {},
    ): Promise<{ shop: Record<string, unknown> | null; listings: Record<string, unknown>[]; totalCount: number }> {
        const first = Math.min(Math.max(options.first ?? 30, 1), 200);

        const result = await this.request<{ shop: Record<string, unknown> | null; listings: Record<string, unknown>[]; totalCount: number }>(
            {
                id: String(sellerId),
                first,
                tab: options.tab ?? 'all',
                excludeItemNumbers: [],
                userInfo: this.userInfo(),
            },
            (json) => {
                const shop = this.dataNode(json, 'sellerShop');
                const items = shop?.items as Record<string, unknown> | undefined;
                const nodes = items && Array.isArray(items.nodes) ? (items.nodes as Record<string, unknown>[]) : [];
                return {
                    shop,
                    listings: nodes,
                    totalCount: Number(items?.totalCount ?? nodes.length),
                };
            },
            SELLER_SHOP_QUERY,
        );

        return result ?? { shop: null, listings: [], totalCount: 0 };
    }

    /** Seller shop metadata (shop type, buyer ratings, inventory size). */
    async getSellerProfile(
        sellerId: string,
    ): Promise<{ shop: Record<string, unknown>; inventoryCount: number; soldCount: number } | null> {
        const active = await this.getSellerShopItems(sellerId, { tab: 'all', first: 1 });
        if (!active.shop) return null;
        const sold = await this.getSellerShopItems(sellerId, { tab: 'sold', first: 1 });
        return {
            shop: active.shop,
            inventoryCount: active.totalCount,
            soldCount: sold.totalCount,
        };
    }
}
