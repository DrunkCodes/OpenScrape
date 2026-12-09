import type {
    ListingSearchRecord, ListingDetailsRecord, ClosetListingsRecord,
    SellerProfileRecord, SoldHistoryRecord, UrlScrapeRecord, ItemStatus,
} from '../types.js';
import type { SearchCardData, ItemDetailData, ProfileData } from './vestiaireClient.js';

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

function priceFields(current: number | null, original: number | null) {
    const orig = original != null && original > 0 ? original : null;
    const discount = (current != null && orig != null && orig > current)
        ? Math.round((1 - current / orig) * 100)
        : null;
    return { discount_percentage: discount };
}

function statusFromPrices(card: SearchCardData): ItemStatus {
    return card.currentPrice != null ? 'available' : null;
}

function brandTitle(card: SearchCardData): string | null {
    const parts = [card.brand, card.name].filter(Boolean) as string[];
    return parts.length ? parts.join(' ') : null;
}

function vintageFlag(url: string): boolean | null {
    if (/\/vintage\//i.test(url)) return true;
    return null;
}

/** Search card → streaming row (fast fields, enrichment off). */
export function mapSearchCard(card: SearchCardData, position: number): ListingSearchRecord {
    const currency = card.currency ?? 'USD';
    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url: card.url ?? '',
        item_id: card.id,
        item_url: card.url ?? '',
        title: brandTitle(card),
        description: null,
        main_image_url: card.imageUrl,
        additional_image_urls: [],
        status: statusFromPrices(card),
        slug: null,
        current_price: card.currentPrice,
        original_price: card.originalPrice,
        currency,
        ...priceFields(card.currentPrice, card.originalPrice),
        shipping_cost: null,
        shipping_discount: null,
        free_shipping: null,
        accepts_offers: null,
        brand: card.brand,
        size: card.size,
        condition: null,
        category: null,
        department: null,
        subcategory: null,
        color: null,
        style_tags: [],
        material: null,
        created_at: null,
        updated_at: null,
        scraped_at: nowIso(),
        likes_count: null,
        comments_count: null,
        is_sold: false,
        seller_username: null,
        seller_id: null,
        seller_location: card.shipsFrom,
        seller_verified: null,
        is_nwt: null,
        is_nwot: null,
        is_vintage: vintageFlag(card.url ?? ''),
        is_promoted: null,
        position,
        detailsFetched: false,
    };
}

/** Detail payload → full listing_details row. */
export function mapDetail(detail: ItemDetailData, url: string): ListingDetailsRecord {
    const currency = detail.currency ?? 'USD';
    const conditionRaw = s(detail.condition);
    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url,
        item_id: detail.itemId,
        item_url: detail.url,
        title: detail.title,
        description: detail.description,
        main_image_url: detail.images[0] ?? null,
        additional_image_urls: detail.images.slice(1),
        status: detail.isSold ? 'sold' : 'available',
        slug: null,
        current_price: detail.currentPrice,
        original_price: detail.originalPrice,
        currency,
        ...priceFields(detail.currentPrice, detail.originalPrice),
        free_shipping: null,
        accepts_offers: detail.accepted,
        brand: detail.brand,
        size: detail.size,
        condition: conditionRaw ? `${conditionRaw} condition` : null,
        category: detail.categoryPath[detail.categoryPath.length - 2] ?? detail.categoryPath[1] ?? null,
        department: detail.categoryPath[0] ?? null,
        subcategory: detail.categoryPath[detail.categoryPath.length - 1] ?? null,
        color: detail.color,
        style_tags: [],
        material: detail.material,
        item_specifics: null,
        created_at: null,
        updated_at: null,
        likes_count: null,
        is_sold: detail.isSold,
        seller_username: detail.sellerName,
        seller_id: detail.sellerId,
        seller_location: detail.shipsFrom,
        seller_verified: null,
        item_location: detail.shipsFrom,
        ships_from: detail.shipsFrom,
        is_vintage: /vintage/i.test(detail.url) ? true : null,
        is_authentic: true,
        hashtags: [],
    };
}

/** Merge enriched detail fields into the SAME search row (no duplicates). */
export function mergeDetailIntoSearch(base: ListingSearchRecord, detail: ItemDetailData): ListingSearchRecord {
    return {
        ...base,
        title: detail.title ?? base.title,
        description: detail.description ?? base.description,
        // Detail pages always expose the real product pictures; prefer them
        // over the search card's (possibly still-lazy) snapshot.
        main_image_url: detail.images[0] ?? base.main_image_url,
        additional_image_urls: detail.images.slice(1),
        status: detail.isSold ? 'sold' : base.status,
        current_price: detail.currentPrice ?? base.current_price,
        original_price: detail.originalPrice ?? base.original_price,
        currency: detail.currency ?? base.currency,
        ...priceFields(detail.currentPrice ?? base.current_price, detail.originalPrice ?? base.original_price),
        accepts_offers: detail.accepted ?? base.accepts_offers,
        size: detail.size ?? base.size,
        condition: detail.condition ? `${detail.condition} condition` : base.condition,
        category: detail.categoryPath[detail.categoryPath.length - 2] ?? base.category,
        department: detail.categoryPath[0] ?? base.department,
        subcategory: detail.categoryPath[detail.categoryPath.length - 1] ?? base.subcategory,
        color: detail.color ?? base.color,
        material: detail.material ?? base.material,
        likes_count: null,
        seller_id: detail.sellerId ?? base.seller_id,
        seller_location: detail.shipsFrom ?? base.seller_location,
        is_sold: detail.isSold,
        detailsFetched: true,
    };
}

/** Seller inventory card → closet_listings row. */
export function mapClosetItem(card: SearchCardData, sellerIdentity: string, position: number): ClosetListingsRecord {
    const currency = card.currency ?? 'USD';
    return {
        featureType: 'closet_listings',
        scrapedAt: nowIso(),
        url: card.url ?? '',
        seller_username: sellerIdentity,
        item_id: card.id,
        item_url: card.url ?? '',
        title: brandTitle(card),
        description: null,
        main_image_url: card.imageUrl,
        additional_image_urls: [],
        status: statusFromPrices(card),
        current_price: card.currentPrice,
        original_price: card.originalPrice,
        currency,
        ...priceFields(card.currentPrice, card.originalPrice),
        brand: card.brand,
        size: card.size,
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

/** Profile payload → seller_profile row. */
export function mapProfile(profile: ProfileData, identity: string): SellerProfileRecord {
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: profile.username
            ? `https://www.vestiairecollective.com/profile/${profile.username}/`
            : `https://www.vestiairecollective.com/profile/${identity}/`,
        seller_username: profile.username ?? identity,
        seller_id: /^\d+$/.test(identity) ? identity : null,
        display_name: profile.displayName,
        bio: profile.bio,
        followers: profile.followers,
        following: profile.following,
        total_sales: profile.productsSold,
        total_listings: profile.productsListed,
        total_likes: profile.productsLiked,
        rating: null,
        avatar_url: profile.avatarUrl,
        city: null,
        state: null,
        country: profile.country,
        is_verified: profile.isTrusted,
        is_trusted: profile.isTrusted,
        usually_ships_within: profile.usuallyShipsWithin,
        badges: profile.badges,
        member_since: null,
    };
}

/** Profile payload → sold_history row (sell-through stats). */
export function mapSoldStats(profile: ProfileData, identity: string): SoldHistoryRecord {
    const listed = profile.productsListed;
    const sold = profile.productsSold;
    const rate = listed != null && sold != null && listed > 0
        ? Math.round((sold / listed) * 1000) / 10
        : null;
    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url: profile.username
            ? `https://www.vestiairecollective.com/profile/${profile.username}/`
            : `https://www.vestiairecollective.com/profile/${identity}/`,
        seller_username: profile.username ?? identity,
        seller_id: /^\d+$/.test(identity) ? identity : null,
        display_name: profile.displayName,
        items_listed: listed,
        items_sold: sold,
        sell_through_rate: rate,
        usually_ships_within: profile.usuallyShipsWithin,
        pass_rate: profile.passRate,
        followers: profile.followers,
        following: profile.following,
        products_liked: profile.productsLiked,
        country: profile.country,
        is_trusted: profile.isTrusted,
        badges: profile.badges,
        note: 'Per-item sold feed is not publicly available; this row carries the marketplace sell-through statistics for the seller.',
    };
}

/** Loose record for scrape_by_url rows. */
export function mapUrlScrape(data: Record<string, unknown>, url: string, pageType: string): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        item_id: s(data.id) ?? s(data.productID) ?? s(data.sku),
        title: s(data.name) ?? s(data.title),
        current_price: parseNumber(data.price) ?? parseNumber(data.current_price),
        original_price: parseNumber(data.original_price),
        brand: s(data.brand),
        size: s(data.size),
        likes_count: parseNumber(data.likes_count),
        seller_username: s(data.seller_username),
        data: {},
    };
}
