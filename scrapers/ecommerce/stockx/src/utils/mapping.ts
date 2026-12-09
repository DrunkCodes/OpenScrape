import type {
    ListingSearchRecord, ListingDetailsRecord, SellerListingsRecord,
    SellerProfileRecord, SoldHistoryRecord, UrlScrapeRecord,
} from '../types.js';
import type { ProductRecord, ProductTile } from './stockxClient.js';

export function nowIso(): string { return new Date().toISOString(); }

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

function stripHtml(v: unknown): string | null {
    const text = s(v);
    if (!text) return null;
    return text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\s+\n/g, '\n').trim();
}

function imageUrl(v: unknown): string | null {
    if (typeof v === 'string' && v) return v.split(' ')[0] ?? null;
    const o = obj(v);
    if (!o) return null;
    return s(o.imageUrl) ?? s(o.url) ?? null;
}

/**
 * Product imagery. The catalog feed nests galleries per style, so flatten
 * whatever shape arrives and keep the order stable.
 */
function mediaImages(product: Record<string, unknown>, limit = 13): string[] {
    const media = obj(product.media);
    if (!media) return [];
    const found = new Set<string>();
    const seenPaths = new Set<string>();

    const add = (value: unknown): void => {
        const url = typeof value === 'string' ? value.split(' ')[0] : imageUrl(value);
        if (!url || !/^https?:\/\//.test(url)) return;
        // The catalog returns the same artwork at several sizes — keep the first.
        const path = url.split('?')[0];
        if (seenPaths.has(path)) return;
        seenPaths.add(path);
        found.add(url);
    };

    add(media.imageUrl);
    add(media.smallImageUrl);
    for (const entry of arr(media.gallery)) {
        if (Array.isArray(entry)) for (const nested of entry) add(nested);
        else add(entry);
        if (found.size >= limit) break;
    }
    for (const entry of arr(media.all360Images)) {
        add(entry);
        if (found.size >= limit) break;
    }
    return [...found].slice(0, limit);
}

/** Trait lookup against the product's own trait list. */
function traitValue(product: Record<string, unknown>, name: string): string | null {
    const wanted = name.toLowerCase();
    for (const entry of arr(product.traits)) {
        const trait = obj(entry);
        if (trait && s(trait.name)?.toLowerCase() === wanted) return s(trait.value);
    }
    return null;
}

function traitList(product: Record<string, unknown>): Record<string, unknown>[] {
    return arr(product.traits).map(obj).filter((x): x is Record<string, unknown> => !!x);
}

/** Colourway / Style / Material style attributes become portable style tags. */
function styleTags(product: Record<string, unknown>): string[] {
    const tags: string[] = [];
    const colorway = traitValue(product, 'Colorway');
    if (colorway) tags.push(...colorway.split('/').map((c) => c.trim().toLowerCase()).filter(Boolean));
    const category = s(product.productCategory) ?? s(product.contentGroup);
    if (category) tags.push(category.toLowerCase());
    const gender = s(product.gender);
    if (gender) tags.push(gender.toLowerCase());
    const style = traitValue(product, 'Style');
    if (style) tags.push(style.toLowerCase());
    return [...new Set(tags)];
}

function releaseDate(product: Record<string, unknown>): string | null {
    return traitValue(product, 'Release Date') ?? s(product.releaseDate);
}

function retailPrice(product: Record<string, unknown>): number | null {
    return parseNumber(traitValue(product, 'Retail Price'));
}

function categoryParts(product: Record<string, unknown>): { category: string | null; subcategory: string | null } {
    const entries = arr(obj(product.categories)?.default).map(obj).filter((x): x is Record<string, unknown> => !!x);
    const level1 = entries.find((entry) => parseNumber(entry.level) === 1);
    const level2 = entries.find((entry) => parseNumber(entry.level) === 2);
    return {
        category: s(level1?.value) ?? s(product.primaryCategory) ?? s(product.productCategory),
        subcategory: s(level2?.value),
    };
}

function pricePair(price: number | null, retail: number | null): { discount: number | null; drop: number | null } {
    if (price != null && retail != null && retail > 0 && retail > price) {
        return { discount: Math.round((1 - price / retail) * 100), drop: Math.round((retail - price) * 100) / 100 };
    }
    return { discount: null, drop: null };
}

/** Pricing pulled from the product's market record, with page fallback. */
function marketPricing(raw: ProductRecord): {
    lowest_ask: number | null;
    highest_bid: number | null;
    last_sale: number | null;
    last_sale_date: string | null;
    sales_last_72_hours: number | null;
    bids_count: number | null;
    asks_count: number | null;
    average_90_days: number | null;
} {
    const market = obj(raw.market);
    const state = obj(market?.state);
    const salesInfo = obj(market?.salesInformation);
    const stats = obj(market?.statistics);
    const lastSaleStats = obj(stats?.lastSale);
    const days90 = obj(stats?.last90Days);
    const domPricing = obj(raw.product.dom_pricing);

    return {
        lowest_ask: parseNumber(obj(state?.lowestAsk)?.amount) ?? parseNumber(domPricing?.lowest_ask),
        highest_bid: parseNumber(obj(state?.highestBid)?.amount) ?? parseNumber(domPricing?.highest_bid),
        last_sale: parseNumber(lastSaleStats?.amount) ?? parseNumber(salesInfo?.lastSale) ?? parseNumber(domPricing?.last_sale),
        last_sale_date: s(lastSaleStats?.updatedAt) ?? null,
        sales_last_72_hours: parseNumber(salesInfo?.salesLast72Hours) ?? parseNumber(domPricing?.sales_recent),
        bids_count: parseNumber(state?.numberOfBids),
        asks_count: parseNumber(state?.numberOfAsks),
        average_90_days: parseNumber(days90?.averagePrice),
    };
}

/* ── Catalog card → listing row ────────────────────────────── */

export function mapSearchTile(tile: ProductTile, position: number): ListingSearchRecord {
    const { discount, drop } = pricePair(tile.ask_price, null);
    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url: tile.url,
        item_id: tile.slug,
        item_url: tile.url,
        title: tile.title,
        description: null,
        main_image_url: tile.image_url,
        additional_image_urls: [],
        status: 'available',
        slug: tile.slug,
        current_price: tile.ask_price,
        original_price: null,
        currency: 'USD',
        discount_percentage: discount,
        price_drop_amount: drop,
        brand: null,
        brand_id: null,
        size: tile.size,
        condition: null,
        category: tile.vertical ? tile.vertical.toLowerCase() : null,
        department: null,
        subcategory: null,
        color: null,
        colors: [],
        style_tags: [],
        material: null,
        productCategory: tile.vertical ? tile.vertical.toLowerCase() : null,
        traits: tile.badges,
        gender: null,
        releaseDate: null,
        manufacturingDate: null,
        last_sale_price: null,
        last_sale_date: null,
        sales_last_72_hours: null,
        highest_bid: null,
        lowest_ask: tile.ask_price,
        bids_count: null,
        asks_count: null,
        created_at: null,
        updated_at: null,
        scraped_at: nowIso(),
        likes_count: null,
        is_sold: false,
        seller_username: null,
        seller_id: null,
        seller_display_name: null,
        seller_avatar_url: null,
        seller_rating: null,
        seller_items_sold: null,
        seller_location: null,
        seller_verified: null,
        seller_last_active: null,
        sizeChart: null,
        position,
        detailsFetched: false,
    };
}

/** Merge richer product data into an existing card without creating a second row. */
export function mergeDetailIntoTile(base: ListingSearchRecord, detail: ListingDetailsRecord): ListingSearchRecord {
    return {
        ...base,
        title: detail.title ?? base.title,
        description: detail.description ?? base.description,
        main_image_url: detail.main_image_url ?? base.main_image_url,
        additional_image_urls: detail.additional_image_urls.length ? detail.additional_image_urls : base.additional_image_urls,
        status: detail.status ?? base.status,
        current_price: detail.current_price ?? base.current_price,
        original_price: detail.original_price ?? base.original_price,
        discount_percentage: detail.discount_percentage ?? base.discount_percentage,
        price_drop_amount: detail.price_drop_amount ?? base.price_drop_amount,
        brand: detail.brand ?? base.brand,
        brand_id: detail.brand_id ?? base.brand_id,
        size: detail.size ?? base.size,
        condition: detail.condition ?? base.condition,
        category: detail.category ?? base.category,
        department: detail.department ?? base.department,
        subcategory: detail.subcategory ?? base.subcategory,
        color: detail.color ?? base.color,
        colors: detail.colors.length ? detail.colors : base.colors,
        style_tags: detail.style_tags.length ? detail.style_tags : base.style_tags,
        material: detail.material ?? base.material,
        productCategory: detail.productCategory ?? base.productCategory,
        traits: detail.traits.length ? detail.traits : base.traits,
        gender: detail.gender ?? base.gender,
        releaseDate: detail.releaseDate ?? base.releaseDate,
        manufacturingDate: detail.manufacturingDate ?? base.manufacturingDate,
        last_sale_price: detail.last_sale_price ?? base.last_sale_price,
        last_sale_date: detail.last_sale_date ?? base.last_sale_date,
        sales_last_72_hours: detail.sales_last_72_hours ?? base.sales_last_72_hours,
        highest_bid: detail.highest_bid ?? base.highest_bid,
        lowest_ask: detail.lowest_ask ?? base.lowest_ask,
        bids_count: detail.bids_count ?? base.bids_count,
        asks_count: detail.asks_count ?? base.asks_count,
        sizeChart: detail.sizeChart ?? base.sizeChart,
        is_sold: detail.is_sold,
        detailsFetched: true,
    };
}

/* ── Structured product record → detail row ────────────────── */

export function mapProductDetail(raw: ProductRecord, url: string): ListingDetailsRecord {
    const product = raw.product;
    const pricing = marketPricing(raw);
    const { category, subcategory } = categoryParts(product);
    const retail = retailPrice(product);
    const { discount, drop } = pricePair(pricing.lowest_ask, retail);
    const gallery = mediaImages(product);
    const mainImage = imageUrl(obj(product.media)?.imageUrl) ?? gallery[0] ?? null;
    const colorway = traitValue(product, 'Colorway');

    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url,
        item_id: s(product.id) ?? s(product.uuid) ?? s(product.urlKey),
        item_url: url,
        title: s(product.title),
        description: stripHtml(product.description),
        main_image_url: mainImage,
        additional_image_urls: gallery.filter((image) => image !== mainImage),
        status: 'available',
        slug: s(product.urlKey),
        current_price: pricing.lowest_ask,
        original_price: retail,
        currency: 'USD',
        discount_percentage: discount,
        price_drop_amount: drop,
        brand: s(product.brand) ?? s(product.primaryCategory),
        brand_id: null,
        size: /\d/.test(s(product.sizeDescriptor) ?? '') ? s(product.sizeDescriptor) : null,
        condition: s(product.condition) ?? 'New & Verified',
        category,
        department: s(product.productCategory) ?? s(product.contentGroup),
        subcategory,
        color: colorway ? colorway.split('/')[0].trim() : null,
        colors: colorway ? colorway.split('/').map((c) => c.trim()).filter(Boolean) : [],
        style_tags: styleTags(product),
        material: traitValue(product, 'Material'),
        productCategory: s(product.productCategory) ?? s(product.contentGroup),
        traits: traitList(product).map((trait) => `${s(trait.name) ?? ''}: ${s(trait.value) ?? ''}`.trim()).filter(Boolean),
        gender: s(product.gender),
        releaseDate: releaseDate(product),
        manufacturingDate: traitValue(product, 'Manufacturing Date'),
        last_sale_price: pricing.last_sale,
        last_sale_date: pricing.last_sale_date,
        sales_last_72_hours: pricing.sales_last_72_hours,
        highest_bid: pricing.highest_bid,
        lowest_ask: pricing.lowest_ask,
        bids_count: pricing.bids_count,
        asks_count: pricing.asks_count,
        created_at: null,
        updated_at: null,
        sold_at: null,
        time_since_listed: null,
        is_newly_listed: null,
        likes_count: null,
        is_sold: false,
        seller_username: s(product.brand),
        seller_id: null,
        seller_display_name: s(product.brand),
        seller_avatar_url: null,
        seller_location: null,
        seller_rating: null,
        seller_items_sold: pricing.asks_count,
        seller_response_rate: null,
        seller_verified: true,
        seller_last_active: null,
        sizeChart: arr(product.variants).length ? arr(product.variants).slice(0, 30) : null,
        is_vintage: null,
        is_authentic: true,
        is_promoted: null,
        accepts_offers: true,
        hashtags: [],
        related_listings: [],
    };
}

/* ── Other features ────────────────────────────────────────── */

export function mapSellerListing(tile: ProductTile, seller: string, position: number): SellerListingsRecord {
    return {
        featureType: 'seller_listings',
        scrapedAt: nowIso(),
        url: tile.url,
        seller_username: seller,
        item_id: tile.slug,
        item_url: tile.url,
        title: tile.title,
        description: null,
        main_image_url: tile.image_url,
        additional_image_urls: [],
        status: 'available',
        current_price: tile.ask_price,
        original_price: null,
        currency: 'USD',
        discount_percentage: null,
        brand: null,
        size: tile.size,
        condition: null,
        color: null,
        category: null,
        department: null,
        likes_count: null,
        created_at: null,
        is_sold: false,
        position,
    };
}

export function mapSoldComp(raw: ProductRecord, seller: string, position: number): SoldHistoryRecord {
    const product = raw.product;
    const pricing = marketPricing(raw);
    const { category } = categoryParts(product);
    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url: raw.url,
        seller_username: seller,
        item_id: s(product.id) ?? s(product.urlKey),
        item_url: raw.url,
        title: s(product.title),
        description: stripHtml(product.description),
        main_image_url: imageUrl(obj(product.media)?.imageUrl),
        additional_image_urls: [],
        current_price: pricing.last_sale,
        original_price: retailPrice(product),
        currency: 'USD',
        discount_percentage: null,
        brand: s(product.brand),
        size: null,
        condition: s(product.condition) ?? 'New & Verified',
        color: traitValue(product, 'Colorway'),
        likes_count: null,
        created_at: null,
        sold_at: pricing.last_sale_date,
        position,
        category,
        last_sale_price: pricing.last_sale,
        sales_last_72_hours: pricing.sales_last_72_hours,
        average_90_days: pricing.average_90_days,
    };
}

export function mapBrandProfile(stats: Record<string, unknown>, brand: string): SellerProfileRecord {
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: `${'https://stockx.com'}/brands/${brand}`,
        seller_username: brand,
        seller_id: null,
        display_name: s(stats.display_name) ?? brand,
        full_name: null,
        bio: s(stats.bio),
        followers: null,
        following: null,
        total_sales: parseNumber(stats.product_count),
        total_listings: parseNumber(stats.listing_count),
        total_likes: null,
        total_earnings: null,
        rating: null,
        avatar_url: null,
        city: null,
        state: null,
        is_verified: true,
        last_active: null,
        member_since: null,
        top_categories: arr(stats.top_categories).filter((x): x is string => typeof x === 'string'),
    };
}

export function mapUrlScrape(tile: ProductTile, url: string, pageType: string): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        item_id: tile.slug,
        title: tile.title,
        current_price: tile.ask_price,
        original_price: null,
        brand: null,
        size: tile.size,
        likes_count: null,
        seller_username: null,
        data: {},
    };
}
