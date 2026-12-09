import { Agent, request, type Dispatcher } from 'undici';
import type { ListingRecord } from '../types.js';
import { numberOrNull, partialListing } from './mapping.js';
import { CollectionError } from './safeLog.js';
export class EtsyApiKeyError extends Error { constructor() { super('Etsy API key was rejected'); } }
const BASE = 'https://openapi.etsy.com/v3/application';
interface ApiMoney { amount: number; divisor: number; currency_code: string }
interface ApiListing { listing_id: number; state: string; title: string; description: string;
    price: ApiMoney; quantity: number; tags: string[]; materials: string[]; shop_id: number; taxonomy_id: number }
interface ApiImage { url_570xN: string | null; url_fullxfull: string | null; rank: number }
interface ApiShop { shop_id: number; shop_name: string; user_id: number | null }
export interface ApiListingBundle { listing: ApiListing; images: ApiImage[]; shopName: string | null;
    sellerId: string | null; category: string | null; rating: number | null; reviewCount: number | null }
export function mapApiListing(bundle: ApiListingBundle): ListingRecord {
    const { listing } = bundle;
    const url = `https://www.etsy.com/listing/${listing.listing_id}`;
    const row = partialListing(url, 'listing_details');
    const ordered = [...bundle.images].sort((a, b) => a.rank - b.rank)
        .map((img) => img.url_fullxfull ?? img.url_570xN).filter((u): u is string => !!u);
    const price = listing.price?.divisor ? listing.price.amount / listing.price.divisor : null;
    row.title = listing.title ?? null;
    row.description = listing.description ?? null;
    row.main_image_url = ordered[0] ?? null;
    row.additional_image_urls = ordered.slice(1);
    row.current_price = price === null ? null : Math.round(price * 100) / 100;
    row.currency = listing.price?.currency_code ?? null;
    row.status = listing.state === 'active' ? 'available' : 'unavailable';
    row.seller_shop_name = bundle.shopName;
    row.seller_id = bundle.sellerId;
    row.seller_url = bundle.shopName ? `https://www.etsy.com/shop/${bundle.shopName}` : null;
    row.rating = bundle.rating;
    row.review_count = bundle.reviewCount;
    row.category = bundle.category;
    row.materials = Array.isArray(listing.materials) ? listing.materials : [];
    row.detailsFetched = true;
    return row;
}
export class EtsyApiClient {
    private dispatcher: Dispatcher | undefined;
    private readonly taxonomy = new Map<number, string | null>();
    constructor(private readonly apiKey: string) {}
    private async json<T>(path: string): Promise<T> {
        if (!this.dispatcher) this.dispatcher = new Agent({ connections: 4 });
        const response = await request(`${BASE}${path}`, { dispatcher: this.dispatcher,
            headers: { 'x-api-key': this.apiKey, accept: 'application/json', 'user-agent': 'etsy-real-time-data/1.0' },
            headersTimeout: 20_000, bodyTimeout: 20_000, signal: AbortSignal.timeout(30_000) });
        if (response.statusCode === 401 || response.statusCode === 403) { await response.body.dump(); throw new EtsyApiKeyError(); }
        if (response.statusCode !== 200) { await response.body.dump(); throw new CollectionError(); }
        const chunks: Buffer[] = []; let size = 0;
        for await (const chunk of response.body) { const buffer = Buffer.from(chunk); size += buffer.length;
            if (size > 512 * 1024) { response.body.destroy(); throw new CollectionError(); } chunks.push(buffer); }
        try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T; }
        catch { throw new CollectionError(); }
    }
    private async optional<T>(path: string): Promise<T | null> {
        try { return await this.json<T>(path); }
        catch (error) { if (error instanceof EtsyApiKeyError) throw error; return null; }
    }
    async close(): Promise<void> { await this.dispatcher?.close(); }
    async listingDetails(listingId: string): Promise<ListingRecord> {
        const listing = await this.json<ApiListing>(`/listings/${listingId}`);
        if (!listing || listing.listing_id === undefined) throw new CollectionError();
        const [images, shop, taxonomyName, reviews] = await Promise.all([
            this.optional<{ results: ApiImage[] }>(`/listings/${listingId}/images`),
            this.optional<ApiShop>(`/shops/${listing.shop_id}`),
            this.taxonomyName(listing.taxonomy_id),
            this.optional<{ results: { rating: number }[] }>(`/shops/${listing.shop_id}/reviews?limit=100`),
        ]);
        const ratings = (reviews?.results ?? []).map((r) => numberOrNull(r.rating)).filter((r): r is number => r !== null);
        return mapApiListing({ listing, images: images?.results ?? [],
            shopName: shop?.shop_name ?? null, sellerId: shop?.user_id !== null && shop?.user_id !== undefined ? String(shop.user_id) : null,
            category: taxonomyName,
            rating: ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length * 100) / 100 : null,
            reviewCount: ratings.length || reviews ? ratings.length : null });
    }
    private async taxonomyName(taxonomyId: number | undefined): Promise<string | null> {
        if (!taxonomyId) return null;
        if (!this.taxonomy.has(taxonomyId)) {
            const node = await this.optional<{ name: string }>(`/seller-taxonomy/nodes/${taxonomyId}`);
            this.taxonomy.set(taxonomyId, node?.name ?? null);
        }
        return this.taxonomy.get(taxonomyId) ?? null;
    }
}
