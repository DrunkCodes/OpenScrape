/**
 * TheRealReal collection core — lightweight structured catalog collection with
 * session reuse, retries, and layered fallbacks. Never logs raw errors:
 * callers present sanitized, user-facing messages only.
 *
 * ── INTERNAL NOTES (maintainer-facing only — never surface any of this in
 *    logs, schemas, webhooks, README, or dataset rows) ─────────────────────
 * Tier shipped: HTTP catalog (no browser).
 *
 *  • Catalog host : https://api.therealreal.com/v2/products
 *                   (+ /v2/designers, /v2/taxons). The public web front door
 *    sits behind a bot wall, but the structured catalog host serves plain
 *    JSON as long as the request carries the client-app user agent
 *    (TheRealReal/<ver> (iPhone; iOS ...)) and comes from a residential IP.
 *  • Behavioral blocks come back as 403 with a challenge payload. They are
 *    per-session: retrying on a FRESH residential session (new __sessid.)
 *    after ~700-900 ms clears them (verified live: 403 → fresh session → 200).
 *    ~80% of requests succeed first try; the retry loop covers the rest.
 *  • Verified query params on /v2/products:
 *      keywords, designer_id, taxon_id,
 *      availability = available | sold | all,
 *      sort = default | relevance | price:asc | price:desc | sold:desc,
 *      limit (server max 100), offset, id, ids, slug
 *  • NOT supported (PX-blocked or silently ignored — do not re-add):
 *      price_min / max_price / min_price (blocked or ignored), condition /
 *      conditions / condition_id (no lookup endpoint, ids unknown),
 *      on_sale / sale / markdown (ignored), taxons / designer (403 — must use
 *      designer_id / taxon_id).
 *  • /v2/products/{id} returns { product } and INCLUDES the description
 *    (HTML <ul>). Search rows carry everything except description.
 *  • Images: https://product-images.therealreal.com/<SKU>_<n>_enlarged.jpg
 *  • Item page: https://www.therealreal.com/products/<dept>/<cat>/<…>/<slug>
 *  • No public seller/closet surface exists — designer (brand) is the shared
 *    identity for inventory / profile / sold features.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';

const BASE = 'https://api.therealreal.com';
const PRODUCTS_PATH = '/v2/products';
const DESIGNERS_PATH = '/v2/designers';
const TAXONS_PATH = '/v2/taxons';

/** Client-app user agent — the catalog host expects this shape. */
const CLIENT_UA = 'TheRealReal/4.50.0 (iPhone; iOS 17.4; Scale/3.00)';

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 20_000;
const MIN_DELAY_MS = 120;

export interface TheRealRealClientOptions {
    /** Called once per session; providers rotate on each call. */
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface ProductQuery {
    keywords?: string;
    designerId?: string;
    taxonId?: string;
    availability?: 'available' | 'sold' | 'all';
    sort?: string;
    limit?: number;
    offset?: number;
    id?: string;
    slug?: string;
}

export interface ProductSearchResult {
    products: Record<string, unknown>[];
    total: number;
    moreAvailable: boolean;
    nextOffset: number;
}

export interface DesignerEntry {
    id: string;
    name: string;
    slug: string;
}

export interface TaxonEntry {
    id: string;
    name: string;
    permalink: string;
    parentId: string | null;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitter(minMs: number, maxMs: number): number {
    return minMs + Math.floor(Math.random() * (maxMs - minMs));
}

/** Normalize designer input to a URL slug: "Hermès" → "hermes". */
function slugify(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function isChallengeStatus(status: number): boolean {
    return status === 403 || status === 429 || status >= 500;
}

export class TheRealRealClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;

    private proxyUrl: string | undefined;
    private readonly dispatchers = new Map<string, ProxyAgent>();
    private warmed = false;
    private warming: Promise<void> | null = null;
    private lastRequestAt = 0;

    private designers: DesignerEntry[] = [];
    private designerById = new Map<string, DesignerEntry>();
    private designerBySlug = new Map<string, DesignerEntry>();
    private taxons: TaxonEntry[] = [];
    private taxonByPermalink = new Map<string, TaxonEntry>();
    private taxonById = new Map<string, TaxonEntry>();

    constructor(options: TheRealRealClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
    }

    /** Load the designer & category indexes once; all features reuse them. */
    async warmUp(): Promise<void> {
        if (this.warmed) return;
        if (this.warming) return this.warming;
        this.warming = (async () => {
            const [designers, taxons] = await Promise.all([
                this.requestJson(DESIGNERS_PATH, new URLSearchParams()),
                this.requestJson(TAXONS_PATH, new URLSearchParams()),
            ]);
            const designerRows = (designers.designers as Array<Record<string, unknown>> | undefined) ?? [];
            for (const row of designerRows) {
                const entry: DesignerEntry = {
                    id: String(row.id ?? ''),
                    name: String(row.name ?? '').trim(),
                    slug: String(row.slug ?? ''),
                };
                if (!entry.id) continue;
                this.designers.push(entry);
                this.designerById.set(entry.id, entry);
                if (entry.slug) this.designerBySlug.set(entry.slug, entry);
            }
            const taxonRows = (taxons.taxons as Array<Record<string, unknown>> | undefined) ?? [];
            for (const row of taxonRows) {
                const entry: TaxonEntry = {
                    id: String(row.id ?? ''),
                    name: String(row.name ?? ''),
                    permalink: String(row.permalink ?? ''),
                    parentId: row.parent_id == null ? null : String(row.parent_id),
                };
                if (!entry.id) continue;
                this.taxons.push(entry);
                this.taxonById.set(entry.id, entry);
                if (entry.permalink) this.taxonByPermalink.set(entry.permalink, entry);
            }
            this.warmed = true;
            this.log('Catalog session ready');
        })();
        try {
            await this.warming;
        } finally {
            this.warming = null;
        }
    }

    /* ── Index lookups ─────────────────────────────────────────────────── */

    resolveDesigner(value: string): DesignerEntry | null {
        const raw = value.trim();
        if (!raw) return null;
        const asSlug = slugify(raw);
        return (
            this.designerBySlug.get(raw.toLowerCase()) ??
            this.designerBySlug.get(asSlug) ??
            this.designers.find((d) => d.name.toLowerCase() === raw.toLowerCase()) ??
            null
        );
    }

    designerName(id: string | null | undefined): string | null {
        if (!id) return null;
        return this.designerById.get(String(id))?.name ?? null;
    }

    resolveTaxon(value: string): TaxonEntry | null {
        const raw = value.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
        if (!raw) return null;
        return this.taxonByPermalink.get(raw) ?? this.taxonById.get(value.trim()) ?? null;
    }

    getDesignerIndex(): readonly DesignerEntry[] {
        return this.designers;
    }

    /** Release pooled connections (used by the local runner before exit). */
    async close(): Promise<void> {
        const agents = [...this.dispatchers.values()];
        this.dispatchers.clear();
        await Promise.all(agents.map((agent) => agent.close().catch(() => undefined)));
    }

    /* ── Catalog reads ────────────────────────────────────────────────── */

    async searchProducts(query: ProductQuery): Promise<ProductSearchResult> {
        const params = new URLSearchParams();
        if (query.keywords) params.set('keywords', query.keywords);
        if (query.designerId) params.set('designer_id', query.designerId);
        if (query.taxonId) params.set('taxon_id', query.taxonId);
        if (query.availability) params.set('availability', query.availability);
        if (query.sort) params.set('sort', query.sort);
        if (query.id) params.set('id', query.id);
        if (query.slug) params.set('slug', query.slug);
        const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
        params.set('limit', String(limit));
        if (query.offset) params.set('offset', String(query.offset));

        const body = await this.requestJson(PRODUCTS_PATH, params);
        const products = (body.products as Array<Record<string, unknown>> | undefined) ?? [];
        const pagination = (body.pagination ?? {}) as {
            total?: number;
            links?: Array<{ rel?: string; offset?: number }>;
        };
        const total = typeof pagination.total === 'number' ? pagination.total : products.length;
        const nextLink = (pagination.links ?? []).find((l) => l.rel === 'next');
        const nextOffset =
            typeof nextLink?.offset === 'number' ? nextLink.offset : (query.offset ?? 0) + products.length;
        return {
            products,
            total,
            moreAvailable: products.length > 0 && nextOffset < total,
            nextOffset,
        };
    }

    /** Single product record — includes the full description. */
    async getProduct(id: string): Promise<Record<string, unknown> | null> {
        try {
            const body = await this.requestJson(
                `${PRODUCTS_PATH}/${encodeURIComponent(id)}`,
                new URLSearchParams(),
            );
            const product = body.product as Record<string, unknown> | undefined;
            return product ?? null;
        } catch (error) {
            if (error instanceof Error && error.message.includes('404')) return null;
            throw error;
        }
    }

    /* ── Core request loop ────────────────────────────────────────────── */

    private async throttle(): Promise<void> {
        const elapsed = Date.now() - this.lastRequestAt;
        if (elapsed < MIN_DELAY_MS) await sleep(jitter(MIN_DELAY_MS - elapsed, MIN_DELAY_MS + 80));
        this.lastRequestAt = Date.now();
    }

    private async ensureProxyUrl(forceRotate = false): Promise<string | undefined> {
        if (!this.proxyUrl || forceRotate) {
            try {
                this.proxyUrl = await this.getProxyUrl();
            } catch {
                // Routing could not be acquired: keep the previous session when
                // there is one, otherwise continue on the default connection.
                // The attempt is treated as failed and retried by the caller.
                return this.proxyUrl;
            }
        }
        return this.proxyUrl;
    }

    /**
     * One reusable agent per session URL. Agents are pooled and never closed
     * mid-run: tearing down a pool while a request is in flight would abort
     * that request (and on Windows can crash the process). The map is bounded
     * so long runs with many session rotations stay small.
     */
    private dispatcherFor(url: string | undefined): ProxyAgent | undefined {
        if (!url) return undefined;
        let agent = this.dispatchers.get(url);
        if (!agent) {
            agent = new ProxyAgent({
                uri: url,
                headersTimeout: REQUEST_TIMEOUT_MS,
                bodyTimeout: REQUEST_TIMEOUT_MS,
            });
            this.dispatchers.set(url, agent);
            if (this.dispatchers.size > 12) {
                const oldestKey = this.dispatchers.keys().next().value;
                if (oldestKey) this.dispatchers.delete(oldestKey);
            }
        }
        return agent;
    }

    /**
     * GET JSON with fresh-session retries on behavioral blocks.
     * Errors are generic; URLs and credentials never leave this method.
     */
    private async requestJson(path: string, params: URLSearchParams): Promise<Record<string, unknown>> {
        const query = params.toString();
        const url = query ? `${BASE}${path}?${query}` : `${BASE}${path}`;
        let lastStatus: number | undefined;

        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
            await this.throttle();
            const proxyUrl = await this.ensureProxyUrl(attempt > 1);
            const dispatcher = this.dispatcherFor(proxyUrl);

            try {
                const response = await undiciFetch(url, {
                    dispatcher,
                    headers: {
                        Accept: 'application/json',
                        'Accept-Language': 'en-US,en;q=0.9',
                        'User-Agent': CLIENT_UA,
                    },
                    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
                });
                lastStatus = response.status;

                if (response.status === 200) {
                    const text = await response.text();
                    try {
                        return JSON.parse(text) as Record<string, unknown>;
                    } catch {
                        throw new Error('response parse failed');
                    }
                }

                // Drain the body so the connection can be reused.
                await response.arrayBuffer().catch(() => undefined);

                if (response.status === 404) {
                    throw new Error('request failed with status 404');
                }
                if (!isChallengeStatus(response.status)) {
                    throw new Error(`request failed with status ${response.status}`);
                }
                // Behavioral block / rate limit / transient upstream error →
                // wait, rotate to a fresh session, and retry.
                await sleep(jitter(700, 1100) * attempt);
            } catch (error) {
                if (error instanceof Error && error.message.includes('status 404')) throw error;
                if (
                    error instanceof Error &&
                    error.message.startsWith('request failed with status') &&
                    !isChallengeStatus(Number(error.message.slice(-3)))
                ) {
                    throw error;
                }
                // Timeout, connection reset, or challenge → wait and retry fresh.
                await sleep(jitter(600, 1000) * attempt);
            }
        }

        throw new Error(lastStatus ? `request failed with status ${lastStatus}` : 'request timed out');
    }
}

