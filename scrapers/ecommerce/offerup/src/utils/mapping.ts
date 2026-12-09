import type {
    ListingSearchRecord,
    ListingDetailsRecord,
    SellerListingsRecord,
    SellerProfileRecord,
    SoldHistoryRecord,
    UrlScrapeRecord,
    ItemStatus,
} from '../types.js';
import type { SearchCard } from './offerupClient.js';

export function nowIso(): string {
    return new Date().toISOString();
}

export function s(v: unknown): string | null {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return null;
}

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

/** Marketplace condition codes → human labels. */
const CONDITION_LABELS: Record<string, string> = {
    NEW: 'New',
    OPEN_BOX: 'Open box',
    REFURBISHED: 'Refurbished',
    USED: 'Used',
    BROKEN: 'For parts / broken',
    OTHER: 'Other',
};

export function conditionLabel(raw: unknown, display: unknown): string | null {
    const label = s(display);
    if (label) return label;
    const code = s(raw)?.toUpperCase();
    if (!code) return null;
    return CONDITION_LABELS[code] ?? code;
}

export function stateToStatus(state: unknown, isSold = false): ItemStatus {
    if (isSold) return 'sold';
    const value = s(state)?.toUpperCase();
    if (!value) return null;
    if (value === 'LISTED') return 'available';
    if (value === 'SOLD') return 'sold';
    if (value === 'PENDING') return 'reserved';
    if (value === 'UNLISTED') return 'not_for_sale';
    if (value === 'REMOVED' || value === 'DELETED') return 'deleted';
    return null;
}

/** Price pair with markdown detection (a baseline equal to the price is not a discount). */
function pricePair(price: unknown, originalPrice: unknown): {
    price: number | null;
    original: number | null;
    discount: number | null;
    drop: number | null;
} {
    const current = parseNumber(price);
    const originalRaw = parseNumber(originalPrice);
    const original = originalRaw != null && current != null && originalRaw > current ? originalRaw : null;
    const discount = original != null && current != null ? Math.round((1 - current / original) * 100) : null;
    const drop = original != null && current != null ? Math.round((original - current) * 100) / 100 : null;
    return { price: current, original, discount, drop };
}

/** Item specifics supplied by the seller (Brand, Size, Color, Material, ...). */
export function mapSpecifics(details: unknown): Record<string, string> | null {
    const out: Record<string, string> = {};
    for (const entry of arr(details)) {
        const item = obj(entry);
        const key = s(item?.key);
        const value = s(item?.value);
        if (key && value) out[key] = value;
    }
    return Object.keys(out).length ? out : null;
}

/** Look up a specific value case-insensitively (e.g. Brand, Size, Color, Material). */
export function specificity(specifics: Record<string, string> | null, ...keys: string[]): string | null {
    if (!specifics) return null;
    const lower = new Map(Object.entries(specifics).map(([k, v]) => [k.toLowerCase(), v]));
    for (const key of keys) {
        const value = lower.get(key.toLowerCase());
        if (value) return value;
    }
    return null;
}

function photoUrls(listing: Record<string, unknown>): string[] {
    const urls: string[] = [];
    for (const entry of arr(listing.photos)) {
        const photo = obj(entry);
        const small = s(obj(photo?.small)?.url);
        const medium = s(obj(photo?.medium)?.url);
        const url = medium ?? small;
        if (url && !urls.includes(url)) urls.push(url);
    }
    return urls;
}

function shippingOptionNames(listing: Record<string, unknown>): string[] | null {
    const names: string[] = [];
    for (const entry of arr(listing.shippingOptions)) {
        const name = s(obj(entry)?.name);
        if (name && !names.includes(name)) names.push(name);
    }
    return names.length ? names : null;
}

function ownerProfile(listing: Record<string, unknown>): Record<string, unknown> | undefined {
    return obj(obj(listing.owner)?.profile);
}

function localArea(listing: Record<string, unknown>): string | null {
    const direct = s(listing.locationName);
    if (direct) return direct;
    return s(obj(ownerProfile(listing)?.location)?.name);
}

function distance(listing: Record<string, unknown>): { miles: number | null; unit: string | null } {
    const dist = obj(listing.distance);
    return { miles: parseNumber(dist?.value), unit: s(dist?.unit) };
}

function sellerIdOf(listing: Record<string, unknown>): string | null {
    return s(listing.ownerId) ?? s(obj(listing.owner)?.id);
}

function sellerNameOf(listing: Record<string, unknown>): string | null {
    const profile = ownerProfile(listing);
    const full = [s(profile?.firstName) ?? s(profile?.name), s(profile?.lastName) ?? s(profile?.last_name)]
        .filter(Boolean)
        .join(' ')
        .trim();
    return full || s(profile?.name) || null;
}

function timeSinceListed(createdAt: string | null): string | null {
    if (!createdAt) return null;
    const ts = new Date(createdAt).getTime();
    if (!Number.isFinite(ts)) return null;
    const days = Math.floor((Date.now() - ts) / 86_400_000);
    if (days <= 0) return 'today';
    if (days === 1) return '1 day';
    if (days < 31) return `${days} days`;
    const months = Math.floor(days / 30);
    return months === 1 ? '1 month' : `${months} months`;
}

function isNewlyListed(createdAt: string | null): boolean | null {
    if (!createdAt) return null;
    const ts = new Date(createdAt).getTime();
    if (!Number.isFinite(ts)) return null;
    return Date.now() - ts < 7 * 86_400_000;
}

/* ── Search cards ─────────────────────────────────────────── */

export function mapSearchCard(card: SearchCard, position: number): ListingSearchRecord {
    const { price, original, discount, drop } = pricePair(card.price, null);
    const listingId = card.listingId;
    const url = listingId ? `https://offerup.com/item/detail/${listingId}` : 'https://offerup.com/';
    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url,
        item_id: listingId,
        item_url: listingId ? url : null,
        title: card.title,
        description: null,
        main_image_url: card.imageUrl,
        additional_image_urls: [],
        status: 'available',
        slug: null,

        current_price: price,
        original_price: original,
        currency: 'USD',
        discount_percentage: discount,
        price_drop_amount: drop,
        is_firm_price: card.isFirmPrice,
        shipping_cost: null,
        shipping_available: null,
        shipping_options: null,
        local_pickup_available: card.flags.includes('LOCAL_PICKUP') ? true : null,
        accepts_offers: null,

        brand: null,
        size: null,
        condition: conditionLabel(card.conditionText, null),
        condition_text: card.conditionText,
        category: null,
        department: null,
        subcategory: null,
        color: null,
        style_tags: [],
        material: null,
        item_specifics: null,
        quantity: null,

        local_area: card.locationName,
        distance_miles: null,
        distance_unit: null,

        created_at: null,
        updated_at: null,
        scraped_at: nowIso(),

        likes_count: null,
        views_count: null,
        is_sold: false,
        badges: [],

        seller_id: null,
        seller_username: null,
        seller_display_name: null,
        seller_verified: null,
        seller_location: null,

        position,
        detailsFetched: false,
    };
}

/* ── Listing details ──────────────────────────────────────── */

export function mapListingDetail(listing: Record<string, unknown>): ListingDetailsRecord {
    const listingId = s(listing.listingId);
    const url = listingId ? `https://offerup.com/item/detail/${listingId}` : 'https://offerup.com/';
    const { price, original, discount, drop } = pricePair(listing.price, listing.originalPrice);
    const specifics = mapSpecifics(listing.details);
    const images = photoUrls(listing);
    const isSold = listing.isSold === true || s(listing.state)?.toUpperCase() === 'SOLD';
    const status = stateToStatus(listing.state, isSold);
    const createdAt = s(listing.postDate);
    const ship = shippingOptionNames(listing);
    const dist = distance(listing);
    const category = obj(listing.category);

    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url,
        item_id: listingId,
        item_url: listingId ? url : null,
        title: s(listing.title),
        description: s(listing.description),
        main_image_url: images[0] ?? null,
        additional_image_urls: images.slice(1),
        status,
        slug: null,

        current_price: price,
        original_price: original,
        currency: 'USD',
        discount_percentage: discount,
        price_drop_amount: drop,
        is_firm_price: typeof listing.isFirmOnPrice === 'boolean' ? listing.isFirmOnPrice : null,
        shipping_cost: null,
        shipping_available: ship ? true : null,
        shipping_options: ship,
        local_pickup_available: null,

        brand: specificity(specifics, 'Brand', 'brand'),
        size: specificity(specifics, 'Size', 'size'),
        condition: conditionLabel(listing.conditionText, listing.conditionDisplayText),
        condition_text: s(listing.conditionText),
        category: s(category?.name) ?? s(category?.id),
        category_id: s(category?.id),
        department: null,
        subcategory: null,
        color: specificity(specifics, 'Color', 'Colour'),
        style_tags: [],
        material: specificity(specifics, 'Material', 'Fabric'),
        item_specifics: specifics,
        quantity: parseNumber(listing.quantity),
        sku: s(listing.sku),

        local_area: localArea(listing),
        distance_miles: dist.miles,
        distance_unit: dist.unit,

        created_at: createdAt,
        updated_at: s(listing.lastEdited),
        sold_at: null,
        time_since_listed: timeSinceListed(createdAt),
        is_newly_listed: isNewlyListed(createdAt),

        likes_count: null,
        views_count: parseNumber(listing.viewCount),
        is_sold: isSold,
        badges: arr(listing.badges).map((b) => String(b)),

        is_stale: typeof listing.isStale === 'boolean' ? listing.isStale : null,
        is_removed: typeof listing.isRemoved === 'boolean' ? listing.isRemoved : null,
        is_archived: typeof listing.isArchived === 'boolean' ? listing.isArchived : null,
        is_unlisted: typeof listing.isUnlisted === 'boolean' ? listing.isUnlisted : null,

        seller_id: sellerIdOf(listing),
        seller_username: sellerNameOf(listing),
        seller_display_name: sellerNameOf(listing),
        seller_verified: typeof ownerProfile(listing)?.verified === 'boolean' ? (ownerProfile(listing)?.verified as boolean) : null,
        seller_location: localArea(listing),

        detailsFetched: true,
    };
}

/* ── Seller inventory ─────────────────────────────────────── */

export function mapSellerListing(
    listing: Record<string, unknown>,
    sellerId: string,
    position: number,
): SellerListingsRecord {
    const listingId = s(listing.listingId);
    const url = listingId ? `https://offerup.com/item/detail/${listingId}` : `https://offerup.com/profile/${sellerId}`;
    const { price, original, discount } = pricePair(listing.price, listing.originalPrice);
    const specifics = mapSpecifics(listing.details);
    const images = photoUrls(listing);
    const isSold = listing.isSold === true || s(listing.state)?.toUpperCase() === 'SOLD';
    const dist = distance(listing);
    const category = obj(listing.category);

    return {
        featureType: 'closet_listings',
        scrapedAt: nowIso(),
        url,
        seller_id: sellerId,
        item_id: listingId,
        item_url: listingId ? url : null,
        title: s(listing.title),
        description: s(listing.description),
        main_image_url: images[0] ?? null,
        additional_image_urls: images.slice(1),
        status: stateToStatus(listing.state, isSold),

        current_price: price,
        original_price: original,
        currency: 'USD',
        discount_percentage: discount,
        is_firm_price: typeof listing.isFirmOnPrice === 'boolean' ? listing.isFirmOnPrice : null,

        brand: specificity(specifics, 'Brand', 'brand'),
        size: specificity(specifics, 'Size', 'size'),
        condition: conditionLabel(listing.conditionText, listing.conditionDisplayText),
        condition_text: s(listing.conditionText),
        color: specificity(specifics, 'Color', 'Colour'),
        category: s(category?.name) ?? s(category?.id),
        department: null,
        material: specificity(specifics, 'Material', 'Fabric'),
        item_specifics: specifics,

        views_count: parseNumber(listing.viewCount),
        local_area: localArea(listing),
        distance_miles: dist.miles,
        created_at: s(listing.postDate),
        is_sold: isSold,
        position,
    };
}

/* ── Seller profile ───────────────────────────────────────── */

export function mapSellerProfile(
    profile: Record<string, unknown>,
    sellerId: string,
    inventoryCount: number | null,
    inventoryHasMore: boolean | null,
): SellerProfileRecord {
    const first = s(profile.firstName) ?? s(profile.name);
    const last = s(profile.lastName) ?? s(profile.last_name);
    const fullName = [first, last].filter(Boolean).join(' ').trim() || null;
    const location = s(obj(profile.location)?.name);
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: `https://offerup.com/profile/${sellerId}`,
        seller_id: sellerId,
        seller_username: fullName ?? s(profile.name),
        display_name: fullName ?? s(profile.name),
        full_name: fullName,
        bio: null,
        followers: parseNumber(profile.followers),
        following: null,
        total_listings: inventoryCount,
        total_sales: null,
        total_likes: null,
        rating: null,
        avatar_url: null,
        city: location,
        state: null,
        seller_location: location,
        is_verified: typeof profile.verified === 'boolean' ? profile.verified : null,
        last_active: null,
        member_since: null,
        inventory_has_more: inventoryHasMore,
    };
}

/** A seller profile placeholder when the public profile is unavailable. */
export function mapSellerProfileFallback(sellerId: string, inventoryCount: number | null): SellerProfileRecord {
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: `https://offerup.com/profile/${sellerId}`,
        seller_id: sellerId,
        seller_username: null,
        display_name: null,
        full_name: null,
        bio: null,
        followers: null,
        following: null,
        total_listings: inventoryCount,
        total_sales: null,
        total_likes: null,
        rating: null,
        avatar_url: null,
        city: null,
        state: null,
        seller_location: null,
        is_verified: null,
        last_active: null,
        member_since: null,
        inventory_has_more: null,
    };
}

/* ── Sold comps ───────────────────────────────────────────── */

export function mapSoldListing(
    listing: Record<string, unknown>,
    sellerId: string | null,
    position: number,
): SoldHistoryRecord {
    const listingId = s(listing.listingId);
    const url = listingId ? `https://offerup.com/item/detail/${listingId}` : `https://offerup.com/profile/${sellerId ?? ''}`;
    const { price, original, discount } = pricePair(listing.price, listing.originalPrice);
    const specifics = mapSpecifics(listing.details);
    const images = photoUrls(listing);
    const category = obj(listing.category);
    const createdAt = s(listing.postDate);

    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url,
        seller_id: sellerId,
        item_id: listingId,
        item_url: listingId ? url : null,
        title: s(listing.title),
        description: s(listing.description)?.slice(0, 280) ?? null,
        main_image_url: images[0] ?? null,
        additional_image_urls: images.slice(1),
        current_price: price,
        original_price: original,
        currency: 'USD',
        discount_percentage: discount,
        brand: specificity(specifics, 'Brand', 'brand'),
        size: specificity(specifics, 'Size', 'size'),
        condition: conditionLabel(listing.conditionText, listing.conditionDisplayText),
        condition_text: s(listing.conditionText),
        color: specificity(specifics, 'Color', 'Colour'),
        category: s(category?.name) ?? s(category?.id),
        views_count: parseNumber(listing.viewCount),
        local_area: localArea(listing),
        created_at: createdAt,
        sold_at: s(listing.soldAt) ?? s(listing.sold_at),
        is_sold: true,
        position,
    };
}

/* ── Direct URL collection ────────────────────────────────── */

export function mapCardToUrlRecord(card: SearchCard, pageUrl: string, pageType: string, position: number): UrlScrapeRecord {
    const listingId = card.listingId;
    const url = listingId ? `https://offerup.com/item/detail/${listingId}` : pageUrl;
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: pageUrl,
        pageType,
        item_id: listingId,
        item_url: listingId ? url : null,
        title: card.title,
        description: null,
        main_image_url: card.imageUrl,
        current_price: parseNumber(card.price),
        original_price: null,
        currency: 'USD',
        condition: conditionLabel(card.conditionText, null),
        brand: null,
        size: null,
        local_area: card.locationName,
        seller_id: null,
        seller_username: null,
        views_count: null,
        position,
        data: {},
    };
}

export function mapDetailToUrlRecord(listing: Record<string, unknown>, pageUrl: string, pageType: string): UrlScrapeRecord {
    const detail = mapListingDetail(listing);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: pageUrl,
        pageType,
        item_id: detail.item_id,
        item_url: detail.item_url,
        title: detail.title,
        description: detail.description,
        main_image_url: detail.main_image_url,
        current_price: detail.current_price,
        original_price: detail.original_price,
        currency: detail.currency,
        condition: detail.condition,
        brand: detail.brand,
        size: detail.size,
        local_area: detail.local_area,
        seller_id: detail.seller_id,
        seller_username: detail.seller_username,
        views_count: detail.views_count,
        position: 1,
        data: {},
    };
}

export function mapSoldToUrlRecord(listing: Record<string, unknown>, pageUrl: string): UrlScrapeRecord {
    const sold = mapSoldListing(listing, null, 1);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: pageUrl,
        pageType: 'listing',
        item_id: sold.item_id,
        item_url: sold.item_url,
        title: sold.title,
        description: sold.description,
        main_image_url: sold.main_image_url,
        current_price: sold.current_price,
        original_price: sold.original_price,
        currency: sold.currency,
        condition: sold.condition,
        brand: sold.brand,
        size: sold.size,
        local_area: sold.local_area,
        seller_id: sold.seller_id,
        seller_username: null,
        views_count: sold.views_count,
        position: 1,
        data: {},
    };
}
