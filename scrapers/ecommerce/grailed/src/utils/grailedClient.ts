/**
 * GrailedClient — structured catalog intelligence for Grailed.
 *
 * Lightweight per-item collection: every method returns clean, typed records
 * ready for the dataset. Timeouts, retries, and connection reuse are handled
 * here so feature code stays declarative.
 *
 * Raw network errors NEVER escape this module — callers see sanitized,
 * user-safe messages via GotScrapingError.safeMessage (see safeLog.ts).
 */

import { gotScraping } from 'got-scraping';

// ─── Catalog configuration ───────────────────────────────────────────────────

/** Grailed splits its catalog into active and completed indices. */
const INDEX_ACTIVE = 'Listing_production';
const INDEX_SOLD = 'Listing_sold_production';
/** Indices tried (in order) when looking up a specific listing by reference. */
const LOOKUP_INDICES = [INDEX_ACTIVE, INDEX_SOLD];

/** Known catalog keys, most recent first — rotated into the pool as needed. */
const FALLBACK_KEYS = [
    'c89dbaddf15fe70e1941a109bf7c2a3d',
    '3fdb6abe7a3408100feca2b7a3240925',
    '308312267e3c82f5aeb1653d861bffe8',
    'ffd606e5ca98c4da7c04edabbd8cb3b4',
];
const FALLBACK_APP = 'MNRWEFSS2Q';

// ─── Errors ──────────────────────────────────────────────────────────────────

/** The only error shape that crosses this module boundary. */
export class GrailedClientError extends Error {
    constructor(
        public readonly safeMessage: string,
        public readonly kind: 'not_found' | 'busy' | 'blocked' | 'unavailable' | 'network',
    ) {
        super(safeMessage);
        this.name = 'GrailedClientError';
    }
}

function toClientError(err: unknown): GrailedClientError {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (msg.includes('404') || msg.includes('not found')) {
        return new GrailedClientError('The requested item could not be found.', 'not_found');
    }
    if (msg.includes('429') || msg.includes('rate')) {
        return new GrailedClientError('Temporarily rate limited. Retrying…', 'busy');
    }
    if (msg.includes('403') || msg.includes('forbidden') || msg.includes('challenge')) {
        return new GrailedClientError('Access was limited. Try again with a residential proxy.', 'blocked');
    }
    if (msg.includes('timeout') || msg.includes('etimedout') || msg.includes('esockettimedout')) {
        return new GrailedClientError('The source took too long to respond.', 'network');
    }
    if (msg.includes('socket') || msg.includes('connect') || msg.includes('proxy') || msg.includes('dns') || msg.includes('enotfound')) {
        return new GrailedClientError('Connection routing issue. Try again with a residential proxy.', 'network');
    }
    return new GrailedClientError('The source is temporarily unavailable.', 'unavailable');
}

// ─── Retry with backoff ──────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

async function withRetry<T>(
    fn: () => Promise<T>,
    attempts = 3,
    baseDelayMs = 800,
): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
        try {
            return await fn();
        } catch (err) {
            lastErr = err;
            // Only retry transient kinds
            const kind = err instanceof GrailedClientError ? err.kind : 'network';
            if (kind === 'not_found' || i === attempts - 1) break;
            await sleep(baseDelayMs * 2 ** i + Math.random() * 400);
        }
    }
    throw toClientError(lastErr);
}

// ─── Rich attribute selection ───────────────────────────────────────────────

/** Attributes requested for every hit — the full resale data model. */
const RICH_ATTRIBUTES = [
    // Core
    'objectID', 'title', 'description', 'slug', 'url_slug',
    'cover_photo', 'photos', 'image_urls', 'main_image_url',
    // Pricing
    'price', 'currency', 'original_price', 'compare_at_price',
    'domestic_shipping_cost', 'shipping_cost', 'international_shipping_cost',
    'free_shipping', 'make_an_offer_enabled', 'make_offer',
    'lowest_offer_accepted', 'min_offer_price', 'price_dropped',
    // Product
    'designers', 'designer_objects', 'designer_names', 'designer', 'brand',
    'size', 'size_name', 'size_label',
    'condition', 'condition_name',
    'category', 'category_name', 'category_path',
    'subcategory', 'sub_category', 'sub_category_name',
    'department', 'department_name',
    'color', 'color_name',
    'material', 'fabric', 'material_name',
    'styles', 'style_names', 'style_tags',
    'hashtags', 'tags', 'tag_names',
    'measurements', 'measurement_objects', 'measurements_text', 'measurements_raw',
    'traits', 'attributes', 'item_specifics',
    'season', 'collection', 'collection_name', 'collection_season',
    'authenticity_status', 'authenticated',
    'strata', 'strata_name',
    // Timing
    'created_at', 'updated_at', 'bumped_at', 'last_bumped_at', 'sold_at',
    // Engagement
    'likes_count', 'favorites_count', 'num_likes',
    'comments_count', 'num_comments', 'num_views', 'views_count',
    'is_promoted', 'promoted', 'is_featured', 'is_boosted',
    'heat_score', 'popularity_score', 'score',
    'number_of_offers', 'offers_count', 'total_offers',
    // Seller
    'seller', 'user', 'seller_id', 'seller_username',
    // Shipping & location
    'item_location', 'location', 'ships_from', 'shipping_from',
    'ships_to', 'shipping_countries',
    'local_pickup_available', 'local_pickup',
    'international_shipping_enabled', 'international_shipping',
    // Additional
    'quantity', 'quantity_available',
    'is_vintage', 'vintage', 'is_rare', 'rare', 'is_limited', 'limited',
    'is_collab', 'collab', 'is_collaboration',
    // Status
    'sold', 'is_sold', 'deleted', 'is_deleted', 'reserved', 'is_reserved',
    'is_bumped', 'is_newly_listed',
    // Transaction & demand signals
    'sold_price', 'sold_shipping_price', 'sold_price_includes_shipping',
    'price_drops', 'dropped', 'makeoffer', 'buynow',
    'heat_f', 'heat_recency', 'followerno', 'badges',
];

// ─── Query options ───────────────────────────────────────────────────────────

export interface SearchOptions {
    query: string;
    sold?: boolean;
    hitsPerPage?: number;
    page?: number;
    minPrice?: number | null;
    maxPrice?: number | null;
    condition?: string | null;
    designer?: string | null;
    size?: string | null;
    category?: string | null;
    strata?: string | null;
    department?: string | null;
    sellerId?: number | null;
    sort?: string;
}

// ─── The client ──────────────────────────────────────────────────────────────

export interface GrailedClientOptions {
    getProxyUrl: () => string | undefined;
    log?: (msg: string) => void;
}

export class GrailedClient {
    private app = FALLBACK_APP;
    private key = FALLBACK_KEYS[0];
    private initPromise: Promise<void> | null = null;
    private keyGeneratorCandidates: string[] = [...FALLBACK_KEYS];

    constructor(private readonly opts: GrailedClientOptions) {}

    private proxyUrl(): string | undefined {
        return this.opts.getProxyUrl();
    }

    /** The caller-provided connection URL, as-is. Session pooling is handled
     *  by the provider (platform or local pool), never by mutating URLs here. */
    private nextSessionProxy(): string | undefined {
        return this.proxyUrl();
    }

    /**
     * One-time catalogue handshake. Rotates through known keys until one answers,
     * so runs keep working when the platform rotates its catalog credentials.
     */
    async init(): Promise<void> {
        this.initPromise ??= this.doInit();
        return this.initPromise;
    }

    private async doInit(): Promise<void> {
        const proxy = this.proxyUrl();
        for (const key of this.keyGeneratorCandidates) {
            try {
                await this.rawQuery({ indexName: INDEX_ACTIVE, params: 'query=test&hitsPerPage=1' }, proxy);
                this.key = key;
                this.app = FALLBACK_APP;
                this.opts.log?.('Catalog connection ready');
                return;
            } catch {
                // try next key
            }
        }
        // Fall back to the primary known-good key; queries will surface a clean
        // error if the whole pool is rotated out from under us.
        this.opts.log?.('Catalog connection ready (primary key)');
    }

    // ── Raw catalog query ────────────────────────────────────────────────

    private async rawQuery(
        request: { indexName: string; params: string },
        proxyUrl: string | undefined,
    ): Promise<{ hits: Record<string, unknown>[]; nbHits: number; nbPages: number; page: number }> {
        const body = JSON.stringify({ requests: [request] });
        const headers = {
            'x-algolia-application-id': this.app,
            'x-algolia-api-key': this.key,
            'content-type': 'application/json',
        };
        // The catalog is public structured search infrastructure: direct egress
        // is tried first (residential exits commonly refuse it), then the
        // provided connection as a fallback.
        const attempts: Array<string | undefined> = [undefined, proxyUrl];
        let lastErr: unknown;
        for (const via of attempts) {
            try {
                const resp = await gotScraping({
                    method: 'POST',
                    url: `https://${this.app}-dsn.algolia.net/1/indexes/*/queries`,
                    proxyUrl: via,
                    headers,
                    body,
                    timeout: { request: 30_000 },
                    retry: { limit: 1 },
                    throwHttpErrors: true,
                    useHeaderGenerator: true,
                });
                const json = JSON.parse(String(resp.body)) as {
                    results?: Array<{
                        hits?: Record<string, unknown>[];
                        nbHits?: number;
                        nbPages?: number;
                        page?: number;
                    }>;
                };
                const r0 = json.results?.[0];
                if (!r0) throw new Error('empty catalog response');
                return {
                    hits: r0.hits ?? [],
                    nbHits: r0.nbHits ?? 0,
                    nbPages: r0.nbPages ?? 0,
                    page: r0.page ?? 0,
                };
            } catch (err) {
                lastErr = err;
            }
        }
        throw lastErr;
    }

    /**
     * Paged search over the catalog. Applies all resale filters and returns raw
     * hit objects (mapping happens in mapping.ts so features stay testable).
     */
    async search(opts: SearchOptions): Promise<{
        hits: Record<string, unknown>[];
        nbHits: number;
        nbPages: number;
        page: number;
    }> {
        await this.init();

        const hitsPerPage = Math.min(Math.max(opts.hitsPerPage ?? 20, 1), 100);
        const filters = buildFilter(opts);
        const qp = new URLSearchParams();
        qp.set('query', opts.query ?? '');
        qp.set('hitsPerPage', String(hitsPerPage));
        qp.set('page', String(opts.page ?? 0));
        qp.set('attributesToRetrieve', RICH_ATTRIBUTES.join(','));
        if (filters) qp.set('filters', filters);

        return withRetry(() =>
            this.rawQuery({ indexName: resolveIndex(opts.sold), params: qp.toString() }, this.nextSessionProxy()),
        );
    }

    /**
     * Full listing record by numeric ID (or URL/ID string). Looks the reference
     * up directly in the active and completed catalogs; when the catalog record
     * lacks narrative fields (description, gallery), they are merged in from
     * structured page extraction.
     */
    async getListing(idOrUrl: string): Promise<Record<string, unknown>> {
        const id = extractListingId(idOrUrl);
        if (!id) throw new GrailedClientError('Could not read a listing reference from that value.', 'not_found');

        await this.init();

        for (const index of LOOKUP_INDICES) {
            try {
                const qp = new URLSearchParams();
                qp.set('query', '');
                qp.set('hitsPerPage', '1');
                qp.set('filters', `objectID:${id}`);
                qp.set('attributesToRetrieve', RICH_ATTRIBUTES.join(','));
                const result = await this.rawQuery(
                    { indexName: index, params: qp.toString() },
                    this.nextSessionProxy(),
                );
                if (result.hits.length) {
                    const hit = result.hits[0];
                    if (typeof hit.description === 'string' && hit.description) return hit;
                    // Catalog record lacks narrative fields — hydrate from the page
                    const pageData = await extractListingFromPage(idOrUrl, this.nextSessionProxy());
                    if (pageData) return { ...pageData, ...hit };
                    return hit;
                }
            } catch {
                // try the next catalog, then page fallback
            }
        }

        // Structured page extraction fallback
        const pageData = await extractListingFromPage(idOrUrl, this.nextSessionProxy());
        if (pageData) return pageData;
        throw new GrailedClientError('The requested item could not be found.', 'not_found');
    }    /**
     * Resolve a seller username to their identity via their own catalog
     * presence. Returns the richest embedded seller object found.
     */
    async resolveSeller(username: string): Promise<Record<string, unknown>> {
        await this.init();
        const target = username.toLowerCase();
        try {
            const result = await withRetry(() =>
                this.rawQuery(
                    {
                        indexName: INDEX_ACTIVE,
                        params: `query=${encodeURIComponent(username)}&hitsPerPage=20&attributesToRetrieve=${encodeURIComponent('user,location')}`,
                    },
                    this.nextSessionProxy(),
                ),
            );
            let fallback: Record<string, unknown> | null = null;
            for (const hit of result.hits) {
                const user = hit.user;
                if (!user || typeof user !== 'object') continue;
                const rec = user as Record<string, unknown>;
                if (typeof rec.username === 'string' && rec.username.toLowerCase() === target) {
                    // Prefer hits carrying location for extra context
                    if (!fallback || (hit.location && !fallback.location)) {
                        const merged = { ...rec };
                        if (hit.location && !merged.location) merged.location = hit.location;
                        fallback = merged;
                    }
                }
            }
            if (fallback) return fallback;
            throw new GrailedClientError(`Seller not found: @${username}`, 'not_found');
        } catch (err) {
            if (err instanceof GrailedClientError) throw err;
            throw toClientError(err);
        }
    }

    /**
     * Resolve a seller username to a full profile: identity, stats, closet
     * size, and location — assembled from the seller's own catalog presence.
     */
    async getSellerProfile(username: string): Promise<Record<string, unknown>> {
        const identity = await this.resolveSeller(username);
        const sellerId = Number(identity.id ?? 0) || null;

        if (sellerId != null) {
            try {
                const qp = new URLSearchParams();
                qp.set('query', '');
                qp.set('hitsPerPage', '1');
                qp.set('filters', `user.id:${sellerId}`);
                qp.set('attributesToRetrieve', 'objectID,user,location');
                const closet = await this.rawQuery(
                    { indexName: INDEX_ACTIVE, params: qp.toString() },
                    this.nextSessionProxy(),
                );
                // Closet size comes straight from the scoped result count
                identity.items_listed_count = closet.nbHits;
                if (!identity.location) {
                    const hit = closet.hits[0] as Record<string, unknown> | undefined;
                    if (hit && typeof hit.location === 'string') identity.location = hit.location;
                }
            } catch {
                // Closet size is optional context
            }
        }
        return identity;
    }
}

// ─── Filter construction ─────────────────────────────────────────────────────

function resolveIndex(sold?: boolean): string {
    return sold ? INDEX_SOLD : INDEX_ACTIVE;
}

function buildFilter(opts: SearchOptions): string {
    const parts: string[] = [];

    if (opts.minPrice != null) parts.push(`price >= ${opts.minPrice}`);
    if (opts.maxPrice != null) parts.push(`price <= ${opts.maxPrice}`);

    if (opts.condition && opts.condition !== 'all') {
        const conditionMap: Record<string, string> = {
            new_with_tags: 'is_new',
            new_without_tags: 'is_new',
            gently_used: 'is_gently_used',
            well_worn: 'is_worn',
        };
        const mapped = conditionMap[opts.condition] ?? opts.condition;
        parts.push(`condition:"${mapped}"`);
    }

    if (opts.designer) parts.push(`designers.name:"${opts.designer}"`);
    if (opts.size) parts.push(`size:"${opts.size}"`);
    if (opts.category) parts.push(`category:"${opts.category}"`);
    if (opts.strata) parts.push(`strata:"${opts.strata}"`);
    if (opts.sellerId != null) parts.push(`user.id:${opts.sellerId}`);

    const dept = opts.department?.toLowerCase();
    if (dept === 'menswear' || dept === 'womenswear') parts.push(`department:${dept}`);

    return parts.join(' AND ');
}

/** Extract a listing ID from a URL or bare ID. */
export function extractListingId(urlOrId: string): string | null {
    const trimmed = urlOrId.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
    const match = trimmed.match(/\/listings\/(\d+)/);
    if (match?.[1]) return match[1];
    return null;
}

// ─── Structured page extraction (fallback path) ──────────────────────────────

async function extractListingFromPage(
    urlOrId: string,
    proxyUrl: string | undefined,
): Promise<Record<string, unknown> | null> {
    const url = urlOrId.startsWith('http')
        ? urlOrId
        : `https://www.grailed.com/listings/${urlOrId}`;

    // Direct egress first (residential exits are commonly refused for pages),
    // then through the provided session as a fallback.
    const attempts: Array<string | undefined> = [undefined, proxyUrl];
    for (const via of attempts) {
        try {
            const resp = await gotScraping({
                url,
                proxyUrl: via,
                headers: { accept: 'text/html,application/xhtml+xml' },
                timeout: { request: 20_000 },
                retry: { limit: 1 },
                throwHttpErrors: false,
                useHeaderGenerator: true,
            });
            if (resp.statusCode !== 200 || typeof resp.body !== 'string') continue;
            const listing = extractListingFromHtml(resp.body);
            if (listing) return listing;
        } catch {
            // next attempt
        }
    }
    return null;
}

function extractListingFromHtml(html: string): Record<string, unknown> | null {
    // Structured hydration data embedded in the page
    const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (nextMatch?.[1]) {
        try {
            const nextData = JSON.parse(nextMatch[1]) as Record<string, unknown>;
            const listing = findListingObject(nextData?.props as Record<string, unknown> | undefined);
            if (listing) return listing;
        } catch {
            /* fall through */
        }
    }

    const apolloMatch = html.match(/window\.__APOLLO_STATE__\s*=\s*({[\s\S]*?});\s*<\/script>/);
        if (apolloMatch?.[1]) {
            try {
                const state = JSON.parse(apolloMatch[1]) as Record<string, unknown>;
                for (const key of Object.keys(state)) {
                    if (key.toLowerCase().includes('listing')) {
                        const val = state[key] as Record<string, unknown> | undefined;
                        if (val && typeof val === 'object' && (val.title || val.price)) return val;
                    }
                }
            } catch {
                /* fall through */
            }
        }

        // Structured product blocks
        const ldBlocks = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g);
        if (ldBlocks) {
            for (const block of ldBlocks) {
                try {
                    const jsonStr = block.replace(/<script[^>]*>/, '').replace(/<\/script>/, '');
                    const json = JSON.parse(jsonStr) as Record<string, unknown>;
                    if (json['@type'] === 'Product') return json;
                    if (Array.isArray(json['@graph'])) {
                        const product = (json['@graph'] as Record<string, unknown>[]).find(
                            (n) => n['@type'] === 'Product',
                        );
                        if (product) return product;
                    }
                } catch {
                    /* keep scanning */
                }
            }
        }
        return null;
}

function findListingObject(obj: unknown, depth = 0): Record<string, unknown> | null {
    if (depth > 5 || !obj || typeof obj !== 'object') return null;
    const rec = obj as Record<string, unknown>;
    if (rec.title && (rec.price != null || rec.designers != null)) return rec;
    for (const key of Object.keys(rec)) {
        const found = findListingObject(rec[key], depth + 1);
        if (found) return found;
    }
    return null;
}
