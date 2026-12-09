/**
 * Structured catalog intelligence.
 *
 * Builds per-store merchandising signals from the store's own public
 * storefront data: platform verification, true catalog size, price spectrum,
 * promotion intensity, freshness (new vs evergreen), availability health,
 * and the current best-seller / new-arrival / top-discount lineups.
 *
 * Design notes (internal):
 * - Bounded: shop info + up to 2 catalog pages + best-seller ordering page.
 * - Never throws: every lookup failure yields null/empty signals so the
 *   store row is still exported (enrich in place, never filter).
 * - No plan/tier inference: the storefront does not publish plan data.
 */

import type { ShopifyClient } from './client.js';

export interface CatalogProduct {
    title: string;
    url: string;
    price: number | null;
    compareAtPrice: number | null;
    discountPct: number | null;
    available: boolean | null;
    createdAt: string | null;
    image: string | null;
}

export interface CatalogIntel {
    isShopify: boolean | null;
    currency: string | null;
    trueProductsCount: number | null;
    trueCollectionsCount: number | null;
    priceMin: number | null;
    priceMax: number | null;
    priceAvg: number | null;
    compareAtRate: number | null;
    avgDiscountPct: number | null;
    outOfStockRate: number | null;
    newArrivals30d: number | null;
    catalogComplete: boolean;
    bestSellers: CatalogProduct[];
    newArrivals: CatalogProduct[];
    topDiscounts: CatalogProduct[];
}

export interface CatalogIntelOptions {
    /** Catalog pages sampled per store (each up to 250 items). Hard-capped internally. */
    maxPages?: number;
    /** Best-seller / new-arrival / top-discount lineup size. Hard-capped internally. */
    lineupSize?: number;
}

const MAX_PAGES = 2;
const MAX_LINEUP = 10;
const NEW_ARRIVAL_DAYS = 30;

function toBaseUrl(storeUrl: string): string | null {
    try {
        const u = new URL(storeUrl);
        return `${u.protocol}//${u.host}`;
    } catch {
        return null;
    }
}

function toNum(v: unknown): number | null {
    const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
    return Number.isFinite(n) && n >= 0 ? n : null;
}

function productUrl(base: string, handle: string): string {
    return `${base}/products/${handle}`;
}

interface RawVariant {
    price?: unknown;
    compare_at_price?: unknown;
    available?: unknown;
}

interface RawProduct {
    title?: unknown;
    handle?: unknown;
    created_at?: unknown;
    images?: Array<{ src?: unknown }>;
    variants?: RawVariant[];
}

function summarizeProduct(base: string, raw: RawProduct): CatalogProduct | null {
    const title = typeof raw.title === 'string' ? raw.title : '';
    const handle = typeof raw.handle === 'string' ? raw.handle : '';
    if (!title || !handle) return null;
    const variants = Array.isArray(raw.variants) ? raw.variants : [];
    let price: number | null = null;
    let compareAt: number | null = null;
    let available: boolean | null = null;
    for (const v of variants) {
        const p = toNum(v.price);
        if (p !== null && (price === null || p < price)) price = p;
        const c = toNum(v.compare_at_price);
        if (c !== null && (compareAt === null || c > compareAt)) compareAt = c;
        if (typeof v.available === 'boolean') {
            available = available === null ? v.available : available || v.available;
        }
    }
    // Fallback: variant-level min may miss when prices vary; keep simple & stable.
    let discountPct: number | null = null;
    if (price !== null && compareAt !== null && compareAt > price && compareAt > 0) {
        discountPct = Math.round(((compareAt - price) / compareAt) * 1000) / 10;
    }
    const images = Array.isArray(raw.images) ? raw.images : [];
    const image = images.length > 0 && typeof images[0]?.src === 'string' ? (images[0].src as string) : null;
    return {
        title,
        url: productUrl(base, handle),
        price,
        compareAtPrice: compareAt,
        discountPct,
        available,
        createdAt: typeof raw.created_at === 'string' ? raw.created_at : null,
        image,
    };
}

function parseProductsPayload(text: string): RawProduct[] {
    try {
        const data = JSON.parse(text) as { products?: unknown };
        return Array.isArray(data.products) ? (data.products as RawProduct[]) : [];
    } catch {
        return [];
    }
}

/** Extract product handles in display order from a collection page. */
function extractOrderedHandles(html: string): string[] {
    const handles: string[] = [];
    const seen = new Set<string>();
    // Product links appear as /products/<handle> in anchors and embedded data.
    const re = /\/products\/([a-z0-9][a-z0-9-]*)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null && handles.length < 60) {
        const h = m[1].toLowerCase().replace(/-+/g, '-');
        if (h.length < 2 || h.startsWith('js-') || seen.has(h)) continue;
        seen.add(h);
        handles.push(h);
    }
    return handles;
}

export async function fetchCatalogIntel(
    storeUrl: string,
    client: ShopifyClient,
    options: CatalogIntelOptions = {},
): Promise<CatalogIntel> {
    const empty: CatalogIntel = {
        isShopify: null,
        currency: null,
        trueProductsCount: null,
        trueCollectionsCount: null,
        priceMin: null,
        priceMax: null,
        priceAvg: null,
        compareAtRate: null,
        avgDiscountPct: null,
        outOfStockRate: null,
        newArrivals30d: null,
        catalogComplete: false,
        bestSellers: [],
        newArrivals: [],
        topDiscounts: [],
    };

    const base = toBaseUrl(storeUrl);
    if (!base) return empty;

    const maxPages = Math.max(1, Math.min(options.maxPages ?? 1, MAX_PAGES));
    const lineupSize = Math.max(1, Math.min(options.lineupSize ?? MAX_LINEUP, MAX_LINEUP));

    // 1. Platform verification + currency (lightweight storefront signal).
    try {
        const text = await client.fetchText(`${base}/cart.json`, { timeout: 12_000, retries: 1 });
        const data = JSON.parse(text) as { currency?: unknown };
        empty.isShopify = true;
        if (typeof data.currency === 'string' && data.currency) empty.currency = data.currency;
    } catch {
        // A missing cart signal means "not verifiable", not "not Shopify":
        // some stores restrict storefront data. Leave isShopify null.
    }

    // 2. Shop info: true catalog size + currency fallback.
    try {
        const text = await client.fetchText(`${base}/meta.json`, { timeout: 12_000, retries: 1 });
        const data = JSON.parse(text) as {
            currency?: unknown;
            published_products_count?: unknown;
            published_collections_count?: unknown;
        };
        if (empty.currency === null && typeof data.currency === 'string' && data.currency) {
            empty.currency = data.currency;
        }
        const pc = toNum(data.published_products_count);
        if (pc !== null) empty.trueProductsCount = Math.round(pc);
        const cc = toNum(data.published_collections_count);
        if (cc !== null) empty.trueCollectionsCount = Math.round(cc);
    } catch {
        /* optional — catalog sampling below still works */
    }

    // 3. Catalog sample: up to maxPages x 250 products.
    const sampled: CatalogProduct[] = [];
    const rawByHandle = new Map<string, RawProduct>();
    try {
        for (let page = 1; page <= maxPages; page += 1) {
            const text = await client.fetchText(`${base}/products.json?limit=250&page=${page}`, {
                timeout: 15_000,
                retries: 1,
            });
            const raws = parseProductsPayload(text);
            if (raws.length === 0) break;
            for (const raw of raws) {
                const s = summarizeProduct(base, raw);
                if (s) {
                    sampled.push(s);
                    if (typeof raw.handle === 'string') rawByHandle.set(raw.handle, raw);
                }
            }
            if (raws.length < 250) break;
        }
    } catch {
        /* partial sample is fine */
    }

    if (sampled.length > 0) {
        const prices = sampled.map((p) => p.price).filter((p): p is number => p !== null);
        if (prices.length > 0) {
            empty.priceMin = Math.min(...prices);
            empty.priceMax = Math.max(...prices);
            empty.priceAvg = Math.round((prices.reduce((a, b) => a + b, 0) / prices.length) * 100) / 100;
        }
        const withCompare = sampled.filter((p) => p.discountPct !== null);
        empty.compareAtRate = Math.round((withCompare.length / sampled.length) * 1000) / 10;
        if (withCompare.length > 0) {
            const sum = withCompare.reduce((a, p) => a + (p.discountPct ?? 0), 0);
            empty.avgDiscountPct = Math.round((sum / withCompare.length) * 10) / 10;
        }
        const withAvail = sampled.filter((p) => p.available !== null);
        if (withAvail.length > 0) {
            const oos = withAvail.filter((p) => p.available === false).length;
            empty.outOfStockRate = Math.round((oos / withAvail.length) * 1000) / 10;
        }
        const cutoff = Date.now() - NEW_ARRIVAL_DAYS * 24 * 3600 * 1000;
        empty.newArrivals30d = sampled.filter((p) => {
            if (!p.createdAt) return false;
            const t = Date.parse(p.createdAt);
            return Number.isFinite(t) && t >= cutoff;
        }).length;

        // New arrivals lineup: newest first.
        empty.newArrivals = [...sampled]
            .filter((p) => p.createdAt && Number.isFinite(Date.parse(p.createdAt as string)))
            .sort((a, b) => Date.parse(b.createdAt as string) - Date.parse(a.createdAt as string))
            .slice(0, lineupSize);

        // Top discounts lineup: highest discount % first.
        empty.topDiscounts = [...sampled]
            .filter((p) => p.discountPct !== null && (p.discountPct as number) > 0)
            .sort((a, b) => (b.discountPct as number) - (a.discountPct as number))
            .slice(0, lineupSize);

        if (empty.trueProductsCount !== null && empty.trueProductsCount <= sampled.length) {
            empty.catalogComplete = true;
        }
    }

    // 4. Best sellers: collection ordering joined to the sampled catalog.
    // Falls back to the sample order when the ordering page is unavailable.
    try {
        const html = await client.fetchText(`${base}/collections/all?sort_by=best-selling`, {
            timeout: 15_000,
            retries: 1,
        });
        const ordered = extractOrderedHandles(html);
        if (ordered.length > 0 && sampled.length > 0) {
            const byHandle = new Map<string, CatalogProduct>();
            for (const p of sampled) {
                const h = p.url.split('/products/')[1]?.toLowerCase() ?? '';
                if (h && !byHandle.has(h)) byHandle.set(h, p);
            }
            const ranked: CatalogProduct[] = [];
            for (const h of ordered) {
                const hit = byHandle.get(h);
                if (hit && !ranked.includes(hit)) ranked.push(hit);
                if (ranked.length >= lineupSize) break;
            }
            // Fill remainder with sampled order so the lineup is always useful.
            for (const p of sampled) {
                if (ranked.length >= lineupSize) break;
                if (!ranked.includes(p)) ranked.push(p);
            }
            empty.bestSellers = ranked.slice(0, lineupSize);
        } else {
            empty.bestSellers = sampled.slice(0, lineupSize);
        }
    } catch {
        empty.bestSellers = sampled.slice(0, lineupSize);
    }

    return empty;
}
