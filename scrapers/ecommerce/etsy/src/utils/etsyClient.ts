import { request, Agent, ProxyAgent, type Dispatcher } from 'undici';
import type { ActorInput, CatalogPage, EtsyCollector, ListingRecord, ShopRecord } from '../types.js';
import { cleanEtsyUrl, listingId, parseCatalog, parseDetails, parseShop } from './mapping.js';
import { EtsyApiClient, EtsyApiKeyError } from './etsyApi.js';
import { CollectionError } from './safeLog.js';
import { jitterPause } from './concurrency.js';
const SORT: Record<string, string> = { relevance: 'most_relevant', newest: 'date_desc', price_low_to_high: 'price_asc', price_high_to_low: 'price_desc' };
const REGION: Record<string, string> = { US: '', UK: '/uk', GB: '/uk', CA: '/ca', AU: '/au' };
export class EtsyClient implements EtsyCollector {
    private dispatcher?: Dispatcher;
    private readonly cache = new Map<string, string>();
    private api: EtsyApiClient | undefined;
    private apiKeyRejected = false;
    constructor(private readonly options: { getProxyUrl: () => Promise<string | undefined> }) {}
    async warmUp(): Promise<void> {
        if (this.dispatcher) return;
        const proxy = await this.options.getProxyUrl();
        this.dispatcher = proxy ? new ProxyAgent({ uri: proxy, connections: 4 }) : new Agent({ connections: 4 });
    }
    async close(): Promise<void> { await this.dispatcher?.close(); await this.api?.close(); this.cache.clear(); }
    private async document(url: string, retries = 2): Promise<string> {
        await this.warmUp();
        for (let attempt = 0; attempt < retries; attempt += 1) {
            try {
                const response = await request(url, { dispatcher: this.dispatcher, maxRedirections: 0,
                    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'accept-language': 'en-US,en;q=0.9' },
                    headersTimeout: 20_000, bodyTimeout: 20_000, signal: AbortSignal.timeout(30_000) });
                if (response.statusCode !== 200) { await response.body.dump(); throw new CollectionError(); }
                const chunks: Buffer[] = []; let size = 0;
                for await (const chunk of response.body) { const buffer = Buffer.from(chunk); size += buffer.length;
                    if (size > 8 * 1024 * 1024) { response.body.destroy(); throw new CollectionError(); } chunks.push(buffer); }
                return Buffer.concat(chunks).toString('utf8');
            } catch { if (attempt + 1 < retries) await jitterPause(120, 300); }
        }
        throw new CollectionError();
    }
    async searchListings(keyword: string, input: ActorInput, page: number): Promise<CatalogPage> {
        const slug = keyword.trim().replace(/\s+/g, '_');
        const url = new URL(`https://www.etsy.com${REGION[input.country ?? 'US'] ?? ''}/market/${encodeURIComponent(slug)}`);
        if (page > 1) url.searchParams.set('page', String(page));
        if (input.searchSort && input.searchSort !== 'relevance') url.searchParams.set('order', SORT[input.searchSort]);
        if (input.searchMinPrice !== undefined) url.searchParams.set('min', String(input.searchMinPrice));
        if (input.searchMaxPrice !== undefined) url.searchParams.set('max', String(input.searchMaxPrice));
        if (input.searchVintageOnly) { url.pathname += '/vintage'; url.searchParams.set('item_type', 'vintage'); url.searchParams.set('explicit', '1'); }
        return parseCatalog(await this.document(url.href), url.href);
    }
    private async shopDocument(shop: string, input: ActorInput, page: number, sold: boolean): Promise<{ body: string; url: string }> {
        const region = REGION[input.country ?? 'US'] ?? '';
        // Keep the reported currency from each record; never pretend converted prices.
        const regions = [...new Set([region, '/uk'])];
        for (const prefix of regions) {
            const url = `https://www.etsy.com${prefix}/shop/${encodeURIComponent(shop)}${sold ? '/sold' : ''}${page > 1 ? `?page=${page}` : ''}`;
            try {
                let body = this.cache.get(url);
                if (!body) { body = await this.document(url, 1); if (this.cache.size >= 2) this.cache.delete(this.cache.keys().next().value!); this.cache.set(url, body); }
                return { body, url };
            } catch { /* try the next public locale */ }
        }
        throw new CollectionError();
    }
    async shopListings(shop: string, input: ActorInput, page: number, sold = false): Promise<CatalogPage> {
        const { body, url } = await this.shopDocument(shop, input, page, sold);
        const result = parseCatalog(body, url, sold);
        for (const row of result.listings) { row.seller_shop_name = shop; row.seller_url = `https://www.etsy.com/shop/${shop}`; }
        return result;
    }
    async shopProfile(shop: string, input: ActorInput): Promise<ShopRecord> {
        const { body, url } = await this.shopDocument(shop, input, 1, false);
        return parseShop(body, shop, url);
    }
    async listingDetails(url: string, input: ActorInput): Promise<ListingRecord> {
        const canonical = cleanEtsyUrl(url);
        // Official read-only API reaches the gated listing route; page HTML stays the fallback.
        const id = listingId(canonical);
        if (input.etsyApiKey && id && !this.apiKeyRejected) {
            try {
                if (!this.api) this.api = new EtsyApiClient(input.etsyApiKey);
                return await this.api.listingDetails(id);
            } catch (error) {
                if (error instanceof EtsyApiKeyError) this.apiKeyRejected = true;
                // Any other API failure drops through to the page-HTML attempt below.
            }
        }
        return parseDetails(await this.document(canonical), canonical);
    }
}
