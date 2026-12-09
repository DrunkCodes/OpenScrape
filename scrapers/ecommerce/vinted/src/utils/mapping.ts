import type {
    ListingSearchRecord,
    ListingDetailsRecord,
    ClosetListingsRecord,
    SellerProfileRecord,
    SoldHistoryRecord,
    UrlScrapeRecord,
    ItemStatus,
} from '../types.js';
import {
    parseMoney,
    currencyFromText,
    relativeToIso,
    extractItemId,
    resolveMarket,
    type VintedCard,
    type MarketConfig,
} from './vintedClient.js';

export function nowIso(): string { return new Date().toISOString(); }

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function num(v: unknown): number | null {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    return parseMoney(v);
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

function itemUrl(id: string | null): string {
    return id ? `https://www.vinted.com/items/${id}` : 'https://www.vinted.com/';
}

function statusOf(isSold: boolean, isReserved?: boolean | null): ItemStatus {
    if (isSold) return 'sold';
    if (isReserved) return 'reserved';
    return 'available';
}

function hashtags(text: string | null): string[] {
    if (!text) return [];
    return [...new Set((text.match(/#[\w']+/g) ?? []).map((h) => h.toLowerCase()))];
}

function crumbsToTaxonomy(crumbs: string[]): { department: string | null; category: string | null } {
    if (!crumbs.length) return { department: null, category: null };
    return {
        department: crumbs[0] ?? null,
        category: crumbs.length > 1 ? crumbs[crumbs.length - 1] ?? null : null,
    };
}

/* ── Search ───────────────────────────────────────────────── */

export function mapSearchCard(card: VintedCard, currencyFallback?: string): ListingSearchRecord {
    const currency = card.currency ?? (currencyFallback ?? resolveMarket(undefined).currency);
    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url: card.url ?? itemUrl(card.id),
        item_id: card.id,
        item_url: card.url ?? itemUrl(card.id),
        title: card.title,
        description: null,
        main_image_url: card.imageUrl,
        additional_image_urls: [],
        status: 'available',

        current_price: card.price,
        original_price: null,
        currency,
        discount_percentage: null,
        price_drop_amount: null,
        total_price: card.totalPrice,
        service_fee: null,
        buyer_protection_included: card.totalPrice != null,

        brand: card.brand,
        brand_id: null,
        size: card.size,
        condition: card.condition,
        category: null,
        department: null,
        color: null,
        style_tags: [],
        material: null,

        created_at: null,
        updated_at: null,
        scraped_at: nowIso(),

        likes_count: card.likesCount,
        views_count: null,
        is_sold: false,
        is_reserved: null,
        is_promoted: card.promoted ? true : null,

        seller_username: null,
        seller_id: null,
        seller_display_name: null,
        seller_avatar_url: null,
        seller_rating: null,
        seller_review_count: null,
        seller_items_sold: null,
        seller_items_listed: null,
        seller_location: null,
        seller_verified: null,
        seller_last_active: null,

        position: card.position,
        detailsFetched: false,
    };
}

/** Merge full-detail fields into an existing search row (in place, no duplicates). */
export function mergeDetailIntoSearch(
    base: ListingSearchRecord,
    detail: ListingDetailsRecord,
): ListingSearchRecord {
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
        total_price: detail.total_price ?? base.total_price,
        service_fee: detail.service_fee ?? base.service_fee,
        buyer_protection_included: detail.buyer_protection_included ?? base.buyer_protection_included,
        brand: detail.brand ?? base.brand,
        brand_id: detail.brand_id ?? base.brand_id,
        size: detail.size ?? base.size,
        condition: detail.condition ?? base.condition,
        category: detail.category ?? base.category,
        department: detail.department ?? base.department,
        color: detail.color ?? base.color,
        style_tags: detail.style_tags.length ? detail.style_tags : base.style_tags,
        material: detail.material ?? base.material,
        created_at: detail.created_at ?? base.created_at,
        updated_at: detail.updated_at ?? base.updated_at,
        likes_count: detail.likes_count ?? base.likes_count,
        views_count: detail.views_count ?? base.views_count,
        is_sold: detail.is_sold,
        is_reserved: detail.is_reserved ?? base.is_reserved,
        seller_username: detail.seller_username ?? base.seller_username,
        seller_id: detail.seller_id ?? base.seller_id,
        seller_display_name: detail.seller_display_name ?? base.seller_display_name,
        seller_avatar_url: detail.seller_avatar_url ?? base.seller_avatar_url,
        seller_location: detail.seller_location ?? base.seller_location,
        seller_items_listed: detail.seller_items_listed ?? base.seller_items_listed,
        seller_last_active: detail.seller_last_active ?? base.seller_last_active,
        detailsFetched: true,
    };
}

/* ── Listing detail ───────────────────────────────────────── */

export function mapListingDetail(
    fields: Record<string, unknown>,
    url: string,
    market: MarketConfig,
): ListingDetailsRecord {
    const images = arr(fields.images).map((x) => String(x)).filter(Boolean);
    const priceText = s(fields.priceText);
    const totalText = s(fields.totalText);
    const description = s(fields.description);
    const crumbs = arr(fields.crumbs).map((x) => String(x));
    const tax = crumbsToTaxonomy(crumbs);
    const isSold = fields.isSold === true;
    const id = extractItemId(url);

    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url,
        item_id: id,
        item_url: url,
        title: s(fields.title),
        description,
        main_image_url: images[0] ?? null,
        additional_image_urls: images.slice(1),
        status: statusOf(isSold),

        current_price: parseMoney(priceText),
        original_price: null,
        currency: currencyFromText(priceText ?? totalText, market.currency),
        discount_percentage: null,
        price_drop_amount: null,
        total_price: parseMoney(totalText),
        service_fee: null,
        buyer_protection_included: totalText != null,
        accepts_offers: null,

        brand: s(fields.brand),
        brand_id: s(fields.brandId),
        size: s(fields.size),
        condition: s(fields.condition),
        category: tax.category,
        department: tax.department,
        color: s(fields.color),
        style_tags: [],
        material: s(fields.material),
        item_specifics: null,

        created_at: relativeToIso(s(fields.uploaded)),
        updated_at: null,
        scraped_at: nowIso(),

        likes_count: num(fields.likesCount),
        views_count: num(fields.viewsCount),
        is_sold: isSold,
        is_reserved: false,
        is_promoted: null,

        seller_username: s(fields.sellerUsername),
        seller_id: s(fields.sellerId),
        seller_display_name: s(fields.sellerUsername),
        seller_avatar_url: s(fields.sellerAvatar),
        seller_location: null,
        seller_rating: null,
        seller_review_count: null,
        seller_items_sold: null,
        seller_items_listed: null,
        seller_verified: null,
        seller_last_active: null,

        item_location: null,
        ships_from: null,
        ships_to: null,

        is_authentic: null,
        hashtags: hashtags(description),
        detailsFetched: true,
    };
}

/* ── Wardrobe ─────────────────────────────────────────────── */

export function mapWardrobeItem(
    item: Record<string, unknown>,
    sellerUsername: string,
    position: number,
): ClosetListingsRecord {
    const id = item.id != null ? String(item.id) : null;
    const price = obj(item.price);
    const total = obj(item.total_item_price);
    const fee = obj(item.service_fee);
    const photos = arr(item.photos).map((p) => obj(p)).filter((p): p is Record<string, unknown> => !!p);
    const mainPhoto = photos.find((p) => p.is_main === true) ?? photos[0];
    const imageUrls = photos.map((p) => s(p.url)).filter((u): u is string => !!u);
    const mainUrl = s(mainPhoto?.url) ?? imageUrls[0] ?? null;
    const currency = s(item.currency) ?? s(price?.currency_code) ?? 'USD';
    const isSold = item.is_closed === true;

    return {
        featureType: 'closet_listings',
        scrapedAt: nowIso(),
        url: s(item.url) ?? itemUrl(id),
        seller_username: sellerUsername,
        item_id: id,
        item_url: s(item.url) ?? itemUrl(id),
        title: s(item.title),
        description: null,
        main_image_url: mainUrl,
        additional_image_urls: imageUrls.filter((u) => u !== mainUrl),
        status: statusOf(isSold, item.is_reserved === true),

        current_price: parseMoney(price?.amount),
        original_price: null,
        currency,
        discount_percentage: null,
        total_price: parseMoney(total?.amount),
        service_fee: parseMoney(fee?.amount),

        brand: s(item.brand),
        size: s(item.size),
        condition: s(item.status),
        color: null,
        category: null,
        department: null,

        likes_count: num(item.favourite_count),
        views_count: num(item.view_count),
        created_at: null,
        is_sold: isSold,
        position,
    };
}

/* ── Seller profile ───────────────────────────────────────── */

export function mapSellerProfile(
    profile: Record<string, unknown>,
    fallbackId: string,
    totalListings: number | null,
): SellerProfileRecord {
    const userId = s(profile.userId) ?? fallbackId;
    const username = s(profile.username) ?? fallbackId;
    const location = s(profile.location);
    const parts = location ? location.split(',').map((p) => p.trim()).filter(Boolean) : [];

    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: `https://www.vinted.com/member/${userId}`,
        seller_username: username,
        seller_id: userId,
        display_name: username,
        full_name: null,
        bio: null,
        followers: num(profile.followers),
        following: num(profile.following),
        total_sales: null,
        total_listings: totalListings,
        total_likes: null,
        rating: num(profile.rating),
        review_count: num(profile.reviewCount),
        avatar_url: s(profile.avatar),
        location,
        city: parts.length > 1 ? parts[0] : null,
        country: parts.length ? parts[parts.length - 1] : null,
        is_verified: null,
        is_business: null,
        last_active: null,
        member_since: null,
    };
}

/* ── Sold comps ───────────────────────────────────────────── */

export function mapSoldComp(
    fields: Record<string, unknown>,
    url: string,
    market: MarketConfig,
    position: number,
): SoldHistoryRecord {
    const detail = mapListingDetail(fields, url, market);
    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url,
        item_id: detail.item_id,
        item_url: url,
        title: detail.title,
        description: detail.description,
        main_image_url: detail.main_image_url,
        additional_image_urls: detail.additional_image_urls,
        status: detail.status,
        is_sold: detail.is_sold,
        current_price: detail.current_price,
        original_price: detail.original_price,
        currency: detail.currency,
        discount_percentage: detail.discount_percentage,
        total_price: detail.total_price,
        brand: detail.brand,
        size: detail.size,
        condition: detail.condition,
        color: detail.color,
        material: detail.material,
        likes_count: detail.likes_count,
        created_at: detail.created_at,
        sold_at: detail.is_sold ? detail.updated_at : null,
        seller_username: detail.seller_username,
        seller_id: detail.seller_id,
        position,
    };
}

/* ── URL scrape ───────────────────────────────────────────── */

export function mapCatalogCardForUrl(
    card: VintedCard,
    pageUrl: string,
    pageType: string,
): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: pageUrl,
        pageType,
        item_id: card.id,
        title: card.title,
        current_price: card.price,
        original_price: null,
        brand: card.brand,
        size: card.size,
        likes_count: card.likesCount,
        seller_username: null,
        data: {},
    };
}

export function mapDetailForUrl(
    fields: Record<string, unknown>,
    pageUrl: string,
    pageType: string,
    market: MarketConfig,
): UrlScrapeRecord {
    const detail = mapListingDetail(fields, pageUrl, market);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: pageUrl,
        pageType,
        item_id: detail.item_id,
        title: detail.title,
        current_price: detail.current_price,
        original_price: detail.original_price,
        brand: detail.brand,
        size: detail.size,
        likes_count: detail.likes_count,
        seller_username: detail.seller_username,
        data: {},
    };
}
