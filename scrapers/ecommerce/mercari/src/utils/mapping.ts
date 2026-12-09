import type {
    ItemRecord,
    SellerProfileRecord,
    UrlScrapeRecord,
    MercariCountryCode,
    ItemStatus,
    ItemCondition,
} from '../types.js';
import type { SearchItem, MercariItem, MercariUser } from './mercariClient.js';

/* ------------------------------------------------------------------ */
/*  Helper functions                                                   */
/* ------------------------------------------------------------------ */

function str(v: unknown): string | null {
    if (v == null || v === '') return null;
    return String(v);
}

function num(v: unknown): number | null {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function bool(v: unknown): boolean | null {
    if (v == null) return null;
    return Boolean(v);
}

function images(item: SearchItem | MercariItem): string[] {
    const raw = item.images ?? [];
    if (Array.isArray(raw) && raw.length) return raw.map(String);
    const single = item.image ?? item.thumbnail ?? null;
    return single ? [String(single)] : [];
}

function mapStatus(raw: string | undefined | null): ItemStatus {
    if (!raw) return 'unknown';
    const s = raw.toLowerCase();
    if (s.includes('on_sale') || s.includes('available') || s.includes('active')) return 'on_sale';
    if (s.includes('sold') || s.includes('completed')) return 'sold';
    if (s.includes('trading')) return 'trading';
    if (s.includes('deleted') || s.includes('removed')) return 'deleted';
    if (s.includes('reserved')) return 'reserved';
    return 'unknown';
}

function mapCondition(raw: string | undefined | null): ItemCondition {
    if (!raw) return 'unknown';
    const c = raw.toLowerCase();
    if (c.includes('new') || c.includes('brand_new') || c.includes('unused') || c.includes('新品')) return 'new';
    if (c.includes('like_new') || c.includes('almost_new') || c.includes('excellent') || c.includes('未使用に近い')) return 'like_new';
    if (c.includes('good') || c.includes('gently') || c.includes('目立った傷や汚れなし')) return 'good';
    if (c.includes('fair') || c.includes('average') || c.includes('やや傷や汚れあり')) return 'fair';
    if (c.includes('poor') || c.includes('bad') || c.includes('全体的に状態が悪い')) return 'poor';
    return 'unknown';
}

function buildItemUrl(itemId: string, country: MercariCountryCode): string {
    if (country === 'JP') return `https://jp.mercari.com/item/${itemId}`;
    return `https://www.mercari.com/us/item/${itemId}`;
}

function buildSellerUrl(sellerId: string, country: MercariCountryCode): string {
    if (country === 'JP') return `https://jp.mercari.com/user/profile/${sellerId}`;
    return `https://www.mercari.com/us/user/${sellerId}`;
}

/** Build a category path array from available category data. */
function buildCategoryPath(item: SearchItem | MercariItem): string[] {
    const path: string[] = [];

    if (Array.isArray(item.categoryPath) && item.categoryPath.length) {
        return item.categoryPath.map((c) => c.name).filter(Boolean);
    }

    const parentName = (item as Record<string, unknown>).parentCategoryName;
    if (parentName && typeof parentName === 'string' && parentName) {
        path.push(parentName);
    }

    if (item.category?.name) {
        path.push(item.category.name);
    }

    const subcat = str(item.subcategory) ?? str((item as Record<string, unknown>).subCategory);
    if (subcat && !path.includes(subcat)) {
        path.push(subcat);
    }

    return path;
}

/** Determine if shipping is free from the available signals. */
function determineFreeShipping(item: SearchItem | MercariItem): boolean {
    if ('freeShipping' in item && Boolean((item as Record<string, unknown>).freeShipping)) return true;

    const payer = str(item.shipping?.payer) ?? str((item as Record<string, unknown>).shippingPayer);
    if (payer) {
        const lower = payer.toLowerCase();
        if (lower.includes('free') || lower.includes('送料込み') || lower === '送料込み(出品者負担)') return true;
        if (lower.includes('seller') || lower.includes('出品者')) return true;
    }

    if ('shippingCost' in item) {
        const cost = num((item as Record<string, unknown>).shippingCost);
        if (cost === 0) return true;
    }

    return false;
}

/** Shipping cost: 0 for free, numeric when known, null otherwise. */
function extractShippingCost(item: SearchItem | MercariItem): number | null {
    if ('shippingCost' in item) {
        const cost = num((item as Record<string, unknown>).shippingCost);
        if (cost !== null) return cost;
    }

    if (determineFreeShipping(item)) return 0;

    return null;
}

function extractSellerLocation(item: SearchItem | MercariItem): string | null {
    const seller = item.seller as Record<string, unknown> | null;
    if (seller) {
        const state = str(seller.state);
        const country = str(seller.country);
        const location = str(seller.location);
        if (location) return location;
        if (state && country) return `${state}, ${country}`;
        if (state) return state;
    }

    return str(item.sellerLocation)
        ?? str(item.shipping?.from)
        ?? str(item.location)
        ?? str(item.itemLocation);
}

/* ------------------------------------------------------------------ */
/*  Raw catalog item → ItemRecord (unified)                            */
/* ------------------------------------------------------------------ */

export function mapItemRecord(
    item: SearchItem | MercariItem,
    country: MercariCountryCode,
    featureType: ItemRecord['featureType'],
    position: number,
): ItemRecord {
    const id = str(item.id) ?? '';
    const imagesList = images(item);
    const now = new Date().toISOString();

    const createdAt = str(item.createdTime);
    const updatedAt = str(item.updatedTime);
    const soldAt = str(item.soldTime) ?? (mapStatus(item.status) === 'sold' ? updatedAt : null);

    let timeSinceListed: string | null = null;
    if (createdAt) {
        const diff = Date.now() - new Date(createdAt).getTime();
        const days = Math.floor(diff / 86400000);
        const hours = Math.floor((diff % 86400000) / 3600000);
        const minutes = Math.floor((diff % 3600000) / 60000);
        if (days > 0) {
            timeSinceListed = `${days}d ${hours}h`;
        } else if (hours > 0) {
            timeSinceListed = `${hours}h ${minutes}m`;
        } else {
            timeSinceListed = `${minutes}m`;
        }
    }

    const isNewlyListed = createdAt
        ? (Date.now() - new Date(createdAt).getTime()) < 86400000
        : null;

    const currentPrice = num(item.price);
    const originalPrice = num(item.originalPrice);
    const discountPercentage = (currentPrice != null && originalPrice != null && originalPrice > currentPrice)
        ? Math.round(((originalPrice - currentPrice) / originalPrice) * 100)
        : null;

    const freeShipping = determineFreeShipping(item);
    const shippingCost = extractShippingCost(item);
    const shippingPayer = str(item.shipping?.payer);

    const categoryPath = buildCategoryPath(item);
    const categoryName = item.category?.name ? str(item.category.name) : null;

    const description = str(item.description) ?? '';
    const hashtags = [...new Set((description.match(/#[\w\u3000-\u9fff]+/g) ?? []).map(t => t.slice(1)))];
    const styleTags = item.tags ?? [];

    const seller = item.seller;
    const sellerLocation = extractSellerLocation(item);

    const quantityAvailable = num(item.quantity) ?? num((item as Record<string, unknown>).quantityAvailable) ?? 1;

    const itemSpecifics = (item.itemSpecifics as Record<string, string>) ?? {};

    const conditionDescription = str(item.conditionDescription)
        ?? str((item as Record<string, unknown>).conditionDescriptionRaw);

    return {
        // Metadata
        featureType,
        country,
        scrapedAt: now,
        url: id ? buildItemUrl(id, country) : '',

        // Core identification
        item_id: id || null,
        title: str(item.name),
        description: description || null,
        main_image_url: imagesList[0] ?? null,
        additional_image_urls: imagesList.slice(1),
        status: mapStatus(item.status),
        slug: str(item.slug),

        // Pricing
        current_price: currentPrice,
        currency: country === 'JP' ? 'JPY' : 'USD',
        original_price: originalPrice,
        discount_percentage: discountPercentage,
        shipping_cost: shippingCost,
        shipping_payer: shippingPayer,
        free_shipping: freeShipping,
        accepts_offers: bool(item.acceptsOffers) ?? bool((item as Record<string, unknown>).allowOffers),
        lowest_offer_accepted: num(item.lowestOfferAccepted),
        price_is_negotiable: bool(item.priceIsNegotiable),

        // Product details
        brand: item.brand?.name ? str(item.brand.name) : null,
        brand_id: str(item.brandId) ?? str(item.brand?.id),
        size: str(item.size),
        condition: mapCondition(item.itemCondition),
        condition_description: conditionDescription,
        category: categoryName,
        category_id: str(item.categoryId),
        subcategory: str(item.subcategory) ?? str((item as Record<string, unknown>).subCategory),
        category_path: categoryPath,
        color: str(item.color),
        material: str(item.material),
        style_tags: Array.isArray(styleTags) ? styleTags.map(String) : [],
        hashtags,
        gender: str(item.gender) ?? str((item as Record<string, unknown>).department),
        item_specifics: itemSpecifics,

        // Timing
        created_at: createdAt,
        updated_at: updatedAt,
        sold_at: soldAt,
        time_since_listed: timeSinceListed,
        is_newly_listed: isNewlyListed,

        // Engagement
        likes_count: num(item.numLikes) ?? num((item as Record<string, unknown>).likes),
        comments_count: num(item.numComments) ?? num((item as Record<string, unknown>).comments),
        views_count: num(item.numViews) ?? num((item as Record<string, unknown>).views),
        is_promoted: bool(item.isPromoted) ?? bool((item as Record<string, unknown>).promoted),
        is_featured: bool(item.isFeatured),
        is_sold: mapStatus(item.status) === 'sold',
        number_of_offers: num(item.numOffers) ?? num((item as Record<string, unknown>).numberOfOffers),

        // Seller
        seller_username: str(seller?.name) ?? str((item as Record<string, unknown>).sellerName),
        seller_id: str(seller?.id) ?? str((item as Record<string, unknown>).sellerId),
        seller_display_name: str((seller as Record<string, unknown>)?.displayName) ?? str(seller?.name),
        seller_avatar_url: str(seller?.avatar) ?? str((seller as Record<string, unknown>)?.avatarUrl),
        seller_location: sellerLocation,
        seller_rating: num(seller?.rating),
        seller_ratings_count: num(seller?.numRatings),
        seller_items_sold: num((seller as Record<string, unknown>)?.itemsSold) ?? num((seller as Record<string, unknown>)?.numSold),
        seller_items_listed: num((seller as Record<string, unknown>)?.itemsListed) ?? num((seller as Record<string, unknown>)?.numListings),
        seller_response_rate: num((seller as Record<string, unknown>)?.responseRate),
        seller_verified: bool((seller as Record<string, unknown>)?.verified) ?? bool((seller as Record<string, unknown>)?.isVerified),
        seller_last_active: str((seller as Record<string, unknown>)?.lastActive),
        seller_join_date: str((seller as Record<string, unknown>)?.joinDate) ?? str((seller as Record<string, unknown>)?.createdTime),

        // Shipping
        item_location: str(item.location) ?? str(item.itemLocation),
        ships_from: str(item.shipping?.from) ?? str((item as Record<string, unknown>).shipsFrom),
        ships_to: Array.isArray(item.shipsTo) ? item.shipsTo.map(String) : [],
        local_pickup_available: bool((item as Record<string, unknown>).localPickupAvailable),
        shipping_method: str(item.shipping?.method),

        // Additional
        quantity_available: quantityAvailable,
        is_handmade: bool(item.isHandmade),
        is_vintage: bool(item.isVintage),
        is_authentic: bool(item.isAuthentic),
        related_items: Array.isArray(item.relatedItems)
            ? item.relatedItems.map(String)
            : [],
        smart_pricing_enabled: bool(item.smartPricingEnabled),

        // Metadata
        position,
        details_fetched: false,
    };
}

/* ------------------------------------------------------------------ */
/*  Enrich search record with full details                             */
/* ------------------------------------------------------------------ */

export function enrichItemWithDetails(
    base: ItemRecord,
    detail: MercariItem,
): ItemRecord {
    const detailImages = images(detail);
    const detailCategoryPath = buildCategoryPath(detail);
    const detailFreeShipping = determineFreeShipping(detail);
    const detailShippingCost = extractShippingCost(detail);
    const detailSellerLocation = extractSellerLocation(detail);
    const detailSeller = detail.seller as Record<string, unknown> | null;

    return {
        ...base,
        title: base.title ?? str(detail.name),
        description: str(detail.description) ?? base.description,
        current_price: num(detail.price) ?? base.current_price,
        original_price: num(detail.originalPrice) ?? base.original_price,
        status: mapStatus(detail.status) !== 'unknown' ? mapStatus(detail.status) : base.status,
        condition: mapCondition(detail.itemCondition) !== 'unknown'
            ? mapCondition(detail.itemCondition)
            : base.condition,
        condition_description: str(detail.conditionDescription)
            ?? str((detail as Record<string, unknown>).conditionDescriptionRaw)
            ?? base.condition_description,
        category: detail.category?.name ? str(detail.category.name) : base.category,
        category_id: str(detail.categoryId) ?? base.category_id,
        category_path: detailCategoryPath.length > 0 ? detailCategoryPath : base.category_path,
        subcategory: str(detail.subcategory) ?? str((detail as Record<string, unknown>).subCategory) ?? base.subcategory,
        brand: detail.brand?.name ? str(detail.brand.name) : base.brand,
        brand_id: str(detail.brandId) ?? str(detail.brand?.id) ?? base.brand_id,
        color: str(detail.color) ?? base.color,
        size: str(detail.size) ?? base.size,
        material: str(detail.material) ?? base.material,
        gender: str(detail.gender) ?? str((detail as Record<string, unknown>).department) ?? base.gender,
        main_image_url: detailImages[0] ?? base.main_image_url,
        additional_image_urls: detailImages.length > 1 ? detailImages.slice(1) : base.additional_image_urls,
        seller_username: str(detail.seller?.name) ?? base.seller_username,
        seller_id: str(detail.seller?.id ?? (detail as Record<string, unknown>).sellerId) ?? base.seller_id,
        seller_display_name: str(detailSeller?.displayName) ?? str(detail.seller?.name) ?? base.seller_display_name,
        seller_avatar_url: str(detail.seller?.avatar) ?? str(detailSeller?.avatarUrl) ?? base.seller_avatar_url,
        seller_location: detailSellerLocation ?? base.seller_location,
        seller_rating: num(detail.seller?.rating) ?? base.seller_rating,
        seller_ratings_count: num(detail.seller?.numRatings) ?? base.seller_ratings_count,
        seller_items_sold: num(detailSeller?.itemsSold) ?? num(detailSeller?.numSold) ?? base.seller_items_sold,
        seller_items_listed: num(detailSeller?.itemsListed) ?? num(detailSeller?.numListings) ?? base.seller_items_listed,
        seller_response_rate: num(detailSeller?.responseRate) ?? base.seller_response_rate,
        seller_verified: bool(detailSeller?.verified) ?? bool(detailSeller?.isVerified) ?? base.seller_verified,
        seller_last_active: str(detailSeller?.lastActive) ?? base.seller_last_active,
        seller_join_date: str(detailSeller?.joinDate) ?? str(detailSeller?.createdTime) ?? base.seller_join_date,
        shipping_payer: str(detail.shipping?.payer) ?? base.shipping_payer,
        shipping_method: str(detail.shipping?.method) ?? base.shipping_method,
        shipping_cost: detailShippingCost ?? base.shipping_cost,
        free_shipping: detailFreeShipping || base.free_shipping,
        ships_from: str(detail.shipping?.from) ?? str((detail as Record<string, unknown>).shipsFrom) ?? base.ships_from,
        ships_to: Array.isArray(detail.shipsTo) && detail.shipsTo.length > 0
            ? detail.shipsTo.map(String)
            : base.ships_to,
        item_location: str(detail.location) ?? str(detail.itemLocation) ?? base.item_location,
        likes_count: num(detail.numLikes) ?? base.likes_count,
        comments_count: num(detail.numComments) ?? base.comments_count,
        views_count: num(detail.numViews) ?? base.views_count,
        accepts_offers: bool(detail.acceptsOffers) ?? bool((detail as Record<string, unknown>).allowOffers) ?? base.accepts_offers,
        lowest_offer_accepted: num(detail.lowestOfferAccepted) ?? base.lowest_offer_accepted,
        price_is_negotiable: bool(detail.priceIsNegotiable) ?? base.price_is_negotiable,
        number_of_offers: num(detail.numOffers) ?? num((detail as Record<string, unknown>).numberOfOffers) ?? base.number_of_offers,
        is_promoted: bool(detail.isPromoted) ?? bool((detail as Record<string, unknown>).promoted) ?? base.is_promoted,
        is_featured: bool(detail.isFeatured) ?? base.is_featured,
        item_specifics: (detail.itemSpecifics as Record<string, string>) && Object.keys(detail.itemSpecifics as Record<string, string>).length > 0
            ? (detail.itemSpecifics as Record<string, string>)
            : base.item_specifics,
        quantity_available: num(detail.quantity) ?? num((detail as Record<string, unknown>).quantityAvailable) ?? base.quantity_available,
        is_handmade: bool(detail.isHandmade) ?? base.is_handmade,
        is_vintage: bool(detail.isVintage) ?? base.is_vintage,
        is_authentic: bool(detail.isAuthentic) ?? base.is_authentic,
        smart_pricing_enabled: bool(detail.smartPricingEnabled) ?? base.smart_pricing_enabled,
        related_items: Array.isArray(detail.relatedItems) && detail.relatedItems.length > 0
            ? detail.relatedItems.map(String)
            : base.related_items,
        slug: str(detail.slug) ?? base.slug,
        style_tags: Array.isArray(detail.tags) && detail.tags.length > 0
            ? detail.tags.map(String)
            : base.style_tags,
        hashtags: base.hashtags,
        // Detail payload carries the authoritative listing timestamps — prefer them
        // so `created_at` / `time_since_listed` are populated (search results lack them).
        ...buildTimingFromDetail(detail, base),
        details_fetched: true,
    };
}

/**
 * Derive listing-age fields from a detail payload when it exposes a creation time.
 * Returns the caller's existing (base) values when no usable timestamp is present.
 */
function buildTimingFromDetail(
    detail: MercariItem,
    base: ItemRecord,
): Pick<ItemRecord, 'created_at' | 'updated_at' | 'time_since_listed' | 'is_newly_listed'> {
    const createdAt = str(detail.createdTime);
    if (!createdAt) {
        return {
            created_at: base.created_at,
            updated_at: str(detail.updatedTime) ?? base.updated_at,
            time_since_listed: base.time_since_listed,
            is_newly_listed: base.is_newly_listed,
        };
    }

    const createdMs = new Date(createdAt).getTime();
    if (!Number.isFinite(createdMs)) {
        return {
            created_at: base.created_at,
            updated_at: str(detail.updatedTime) ?? base.updated_at,
            time_since_listed: base.time_since_listed,
            is_newly_listed: base.is_newly_listed,
        };
    }

    const diff = Date.now() - createdMs;
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor((diff % 86400000) / 3600000);
    const minutes = Math.floor((diff % 3600000) / 60000);
    const timeSinceListed = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;

    return {
        created_at: createdAt,
        updated_at: str(detail.updatedTime) ?? base.updated_at,
        time_since_listed: timeSinceListed,
        is_newly_listed: diff < 86400000,
    };
}

/* ------------------------------------------------------------------ */
/*  User profile → SellerProfileRecord                                 */
/* ------------------------------------------------------------------ */

export function mapSellerProfile(
    user: MercariUser,
    country: MercariCountryCode,
): SellerProfileRecord {
    const location = str(user.location)
        ?? ([str(user.state), str(user.country)].filter(Boolean).join(', ') || null);

    return {
        featureType: 'seller_profile',
        country,
        scrapedAt: new Date().toISOString(),
        url: buildSellerUrl(user.id ?? '', country),
        seller_id: str(user.id) ?? '',
        seller_username: str(user.name) ?? str((user as Record<string, unknown>).username),
        seller_display_name: str(user.displayName) ?? str(user.name),
        seller_avatar_url: str(user.avatar) ?? str(user.avatarUrl),
        seller_description: str(user.description) ?? str(user.bio),
        seller_rating: num(user.rating),
        seller_ratings_count: num(user.numRatings) ?? num(user.ratingsCount),
        seller_items_sold: num(user.numSold) ?? num(user.itemsSold),
        seller_items_listed: num(user.numListings) ?? num(user.itemsListed),
        seller_followers: num(user.numFollowers),
        seller_following: num(user.numFollowing),
        seller_join_date: str(user.joinDate) ?? str(user.createdTime),
        seller_last_active: str(user.lastActive),
        seller_verified: bool(user.isVerified) ?? bool(user.verified),
        seller_location: location,
        seller_response_rate: num(user.responseRate),
        seller_response_time: str(user.responseTime),
    };
}

/* ------------------------------------------------------------------ */
/*  Item → UrlScrapeRecord                                             */
/* ------------------------------------------------------------------ */

export function mapUrlScrapeItem(
    item: MercariItem | Record<string, unknown>,
    pageType: string,
    url: string,
    country: MercariCountryCode,
): UrlScrapeRecord {
    const id = str(item.id) ?? null;
    return {
        featureType: 'scrape_by_url',
        country,
        scrapedAt: new Date().toISOString(),
        url,
        pageType,
        item_id: id,
        title: str(item.name) ?? str(item.title),
        current_price: num(item.price) ?? num(item.currentPrice),
        data: item as Record<string, unknown>,
    };
}
