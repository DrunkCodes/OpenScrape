import type {
    ListingSearchRecord, ListingDetailsRecord, ClosetListingsRecord,
    SellerProfileRecord, SoldHistoryRecord, UrlScrapeRecord,
} from '../types.js';
import type { CatalogCard, DetailData, SellerPageData } from './kleinanzeigenClient.js';

export function nowIso(): string { return new Date().toISOString(); }

/** "Gestern, 17:21" / "Heute, 09:12" / "27.09.2026" → best-effort ISO timestamp. */
export function parsePostedAt(text: string | null): string | null {
    if (!text) return null;
    const t = text.trim();
    const now = new Date();
    const deDate = (d: string): Date | null => {
        const m = d.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
        if (!m) return null;
        return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    };
    if (/^Heute/i.test(t)) {
        const m = t.match(/(\d{1,2}):(\d{2})/);
        const d = new Date(now);
        if (m) d.setHours(Number(m[1]), Number(m[2]), 0, 0);
        return d.toISOString();
    }
    if (/^Gestern/i.test(t)) {
        const m = t.match(/(\d{1,2}):(\d{2})/);
        const d = new Date(now);
        d.setDate(d.getDate() - 1);
        if (m) d.setHours(Number(m[1]), Number(m[2]), 0, 0);
        return d.toISOString();
    }
    const dm = t.match(/(\d{1,2})\.(\d{1,2})\.?\.?\s*(\d{1,2}):(\d{2})?/);
    if (dm) {
        return new Date(
            now.getFullYear(),
            Number(dm[2]) - 1,
            Number(dm[1]),
            dm[3] ? Number(dm[3]) : 0,
            dm[4] ? Number(dm[4]) : 0,
        ).toISOString();
    }
    const full = deDate(t);
    if (full) return full.toISOString();
    return null;
}

/** Condition chips like "Neu mit Etikett" → the site's own enum token. */
export function normalizeCondition(detailCondition: string | null, tags: string[]): string | null {
    const source = [detailCondition ?? '', ...tags].join(' ');
    const t = source.toLowerCase();
    if (/neu mit etikett/.test(t)) return 'new_with_tags';
    if (/^\s*neu(\s|$|\()/.test(t)) return 'new';
    if (/sehr gut/.test(t)) return 'like_new';
    if (/gut(\s|$)/.test(t)) return 'ok';
    if (/in ordnung/.test(t)) return 'alright';
    return detailCondition ? detailCondition.toLowerCase() : null;
}

function listingUrl(card: CatalogCard): string {
    return card.href ?? 'https://www.kleinanzeigen.de/';
}

function pricePair(card: CatalogCard): { price: number | null; original: number | null; discount: number | null } {
    const price = card.price;
    const original = card.oldPrice;
    const discount = price != null && original != null && original > price
        ? Math.round((1 - price / original) * 100)
        : null;
    return { price, original, discount };
}

function wantedTag(tags: string[], card: CatalogCard): boolean {
    return card.isWanted || tags.some((t) => /Gesucht/i.test(t));
}

/* ── Search card (fast row) ──────────────────────────────────────────────── */

export function mapSearchCard(card: CatalogCard, position: number): ListingSearchRecord {
    const { price, original, discount } = pricePair(card);
    const isWanted = wantedTag(card.tags, card);
    const isBuyNow = card.tags.some((t) => /Direkt kaufen/i.test(t))
        || (price != null && !card.priceNegotiable);
    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url: listingUrl(card),
        item_id: card.adId,
        item_url: listingUrl(card),
        title: card.title,
        description: card.description,
        main_image_url: card.imageUrl,
        additional_image_urls: [],
        status: card.isSold ? 'sold' : (isWanted ? 'not_for_sale' : 'available'),
        slug: null,
        current_price: price,
        original_price: original,
        currency: price != null ? 'EUR' : null,
        discount_percentage: discount,
        price_drop_amount: null,
        shipping_cost: null,
        shipping_discount: null,
        free_shipping: card.tags.some((t) => /Versand möglich/i.test(t)) ? null : null,
        accepts_offers: card.tags.some((t) => /VB|Direkt kaufen/i.test(t)) ? true : null,
        is_buy_now: isBuyNow,
        is_wanted: isWanted,
        brand: null,
        size: card.tags.find((t) => !/Versand|Direkt kaufen|Gesucht|OK/i.test(t)) ?? null,
        condition: normalizeCondition(null, card.tags),
        category: null,
        department: null,
        subcategory: null,
        color: null,
        style_tags: [],
        pattern: null,
        material: null,
        created_at: parsePostedAt(card.postedText),
        updated_at: null,
        scraped_at: nowIso(),
        likes_count: null,
        shares_count: null,
        comments_count: null,
        is_sold: card.isSold,
        number_of_offers: null,
        seller_username: null,
        seller_id: null,
        seller_display_name: null,
        seller_avatar_url: null,
        seller_rating: null,
        seller_love_notes_count: null,
        seller_items_sold: null,
        seller_closet_size: null,
        seller_location: card.location,
        seller_verified: null,
        seller_last_active: null,
        is_nwt: card.tags.some((t) => /Neu mit Etikett/i.test(t)),
        is_nwot: false,
        is_handmade: null,
        is_vintage: null,
        is_promoted: null,
        bundle_discount: null,
        position,
        detailsFetched: false,
    };
}

/* ── Detail enrichment (merged onto the same search row) ─────────────────── */

export function mergeDetailIntoSearch(
    base: ListingSearchRecord,
    detail: DetailData,
): ListingSearchRecord {
    const discount = detail.price != null && detail.oldPrice != null && detail.oldPrice > detail.price
        ? Math.round((1 - detail.price / detail.oldPrice) * 100)
        : null;
    const drop = detail.price != null && detail.oldPrice != null && detail.oldPrice > detail.price
        ? Math.round((detail.oldPrice - detail.price) * 100) / 100
        : null;
    const tags = Object.entries(detail.details).map(([k, v]) => `${k}: ${v}`);
    return {
        ...base,
        title: detail.title ?? base.title,
        description: detail.description ?? base.description,
        main_image_url: detail.imageUrls[0] ?? base.main_image_url,
        additional_image_urls: detail.imageUrls.slice(1),
        status: detail.isSold ? 'sold' : base.status,
        current_price: detail.price ?? base.current_price,
        original_price: detail.oldPrice ?? base.original_price,
        currency: 'EUR',
        discount_percentage: discount ?? base.discount_percentage,
        price_drop_amount: drop,
        shipping_cost: detail.shippingCost,
        free_shipping: detail.shippingCost === 0 ? true : (detail.shippingCost != null ? false : null),
        accepts_offers: detail.offerEnabled ?? base.accepts_offers,
        is_buy_now: detail.buyNowEnabled ?? base.is_buy_now,
        is_wanted: base.is_wanted,
        brand: detail.brand ?? base.brand,
        size: detail.size ?? base.size,
        condition: normalizeCondition(detail.condition, []) ?? base.condition,
        category: detail.category ?? base.category,
        department: detail.categoryPath[0] ?? base.department,
        subcategory: detail.categoryPath[1] ?? base.subcategory,
        color: detail.color ?? base.color,
        style_tags: tags.slice(0, 12),
        material: null,
        created_at: parsePostedAt(detail.listedDateText) ?? base.created_at,
        likes_count: null,
        seller_username: detail.sellerName ?? base.seller_username,
        seller_id: detail.sellerId ?? base.seller_id,
        seller_location: detail.locality ?? base.seller_location,
        seller_verified: detail.sellerVerified ?? base.seller_verified,
        is_nwt: /neu mit etikett/i.test(detail.condition ?? '') || base.is_nwt,
        is_sold: detail.isSold || base.is_sold,
        detailsFetched: true,
    };
}

/* ── Full listing details row ────────────────────────────────────────────── */

export function mapDetailRecord(detail: DetailData, url: string): ListingDetailsRecord {
    const discount = detail.price != null && detail.oldPrice != null && detail.oldPrice > detail.price
        ? Math.round((1 - detail.price / detail.oldPrice) * 100)
        : null;
    const drop = detail.price != null && detail.oldPrice != null && detail.oldPrice > detail.price
        ? Math.round((detail.oldPrice - detail.price) * 100) / 100
        : null;
    const tags = Object.entries(detail.details).map(([k, v]) => `${k}: ${v}`);
    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url,
        item_id: detail.adId,
        item_url: url,
        title: detail.title,
        description: detail.description,
        main_image_url: detail.imageUrls[0] ?? null,
        additional_image_urls: detail.imageUrls.slice(1),
        status: detail.isSold ? 'sold' : 'available',
        slug: null,
        current_price: detail.price,
        original_price: detail.oldPrice,
        currency: 'EUR',
        discount_percentage: discount,
        price_drop_amount: drop,
        shipping_cost: detail.shippingCost,
        shipping_discount: null,
        free_shipping: detail.shippingCost === 0 ? true : (detail.shippingCost != null ? false : null),
        lowest_offer_accepted: null,
        is_buy_now: detail.buyNowEnabled,
        is_wanted: false,
        brand: detail.brand,
        brand_id: null,
        size: detail.size,
        condition: normalizeCondition(detail.condition, []),
        category: detail.category,
        department: detail.categoryPath[0] ?? null,
        subcategory: detail.categoryPath[1] ?? null,
        color: detail.color,
        colors: detail.color ? [detail.color] : [],
        style_tags: tags.slice(0, 12),
        pattern: null,
        material: null,
        item_specifics: Object.keys(detail.details).length ? detail.details : null,
        quantity_available: null,
        created_at: parsePostedAt(detail.listedDateText),
        updated_at: null,
        sold_at: null,
        last_price_drop_at: null,
        time_since_listed: null,
        is_newly_listed: null,
        likes_count: null,
        shares_count: null,
        comments_count: null,
        is_sold: detail.isSold,
        number_of_offers: null,
        seller_username: detail.sellerName,
        seller_id: detail.sellerId,
        seller_display_name: detail.sellerName,
        seller_avatar_url: null,
        seller_location: detail.locality,
        seller_rating: null,
        seller_love_notes_count: null,
        seller_items_sold: null,
        seller_closet_size: detail.sellerActiveAds,
        seller_response_rate: null,
        seller_verified: detail.sellerVerified,
        seller_last_active: null,
        seller_bundle_discount_percentage: null,
        item_location: detail.locality,
        ships_from: detail.locality,
        ships_to: /Versand möglich/i.test(detail.shippingCost != null ? 'ja' : '') ? 'DE' : null,
        local_pickup_available: null,
        is_nwt: /neu mit etikett/i.test(detail.condition ?? ''),
        is_nwot: false,
        is_handmade: null,
        is_vintage: null,
        is_authentic: null,
        is_promoted: null,
        accepts_offers: detail.offerEnabled,
        bundle_discount: null,
        hashtags: [],
        related_listings: [],
        party_name: null,
    };
}

/* ── Closet rows (seller inventory) ──────────────────────────────────────── */

export function mapClosetCard(card: CatalogCard, sellerUsername: string, position: number): ClosetListingsRecord {
    const { price, original, discount } = pricePair(card);
    const isWanted = wantedTag(card.tags, card);
    return {
        featureType: 'closet_listings',
        scrapedAt: nowIso(),
        url: listingUrl(card),
        seller_username: sellerUsername,
        item_id: card.adId,
        item_url: listingUrl(card),
        title: card.title,
        description: card.description,
        main_image_url: card.imageUrl,
        additional_image_urls: [],
        status: card.isSold ? 'sold' : (isWanted ? 'not_for_sale' : 'available'),
        current_price: price,
        original_price: original,
        currency: price != null ? 'EUR' : null,
        discount_percentage: discount,
        free_shipping: null,
        is_buy_now: card.tags.some((t) => /Direkt kaufen/i.test(t)),
        is_wanted: isWanted,
        brand: null,
        size: card.tags.find((t) => !/Versand|Direkt kaufen|Gesucht|OK/i.test(t)) ?? null,
        condition: normalizeCondition(null, card.tags),
        color: null,
        category: null,
        department: null,
        likes_count: null,
        created_at: parsePostedAt(card.postedText),
        is_sold: card.isSold,
        position,
    };
}

/* ── Sold history rows (from the active inventory snapshot) ─────────────── */

export function mapSoldFromCloset(
    card: CatalogCard,
    sellerUsername: string,
    position: number,
    soldAt: string | null,
): SoldHistoryRecord {
    const { price, original, discount } = pricePair(card);
    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url: listingUrl(card),
        seller_username: sellerUsername,
        item_id: card.adId,
        item_url: listingUrl(card),
        title: card.title,
        description: card.description,
        main_image_url: card.imageUrl,
        additional_image_urls: [],
        current_price: price,
        original_price: original,
        currency: price != null ? 'EUR' : null,
        discount_percentage: discount,
        brand: null,
        size: card.tags.find((t) => !/Versand|Direkt kaufen|Gesucht|OK/i.test(t)) ?? null,
        condition: normalizeCondition(null, card.tags),
        color: null,
        likes_count: null,
        created_at: parsePostedAt(card.postedText),
        sold_at: soldAt,
        is_buy_now: card.tags.some((t) => /Direkt kaufen/i.test(t)),
        is_wanted: wantedTag(card.tags, card),
        position,
    };
}

/* ── Seller profile ──────────────────────────────────────────────────────── */

export function mapSellerProfile(
    seller: SellerPageData,
    username: string,
    reputation: { averageRating: number | null; reviewCount: number | null } | null,
): SellerProfileRecord {
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: `https://www.kleinanzeigen.de/s-bestandsliste.html?userId=${seller.sellerId ?? username}`,
        seller_username: seller.sellerName ?? username,
        seller_id: seller.sellerId,
        display_name: seller.sellerName ?? username,
        full_name: null,
        bio: null,
        followers: null,
        following: null,
        total_sales: null,
        total_listings: seller.activeAdsCount,
        total_likes: null,
        total_earnings: null,
        rating: reputation?.averageRating ?? null,
        love_notes_count: reputation?.reviewCount ?? null,
        avatar_url: null,
        city: null,
        state: null,
        is_verified: seller.badges.some((b) => /TOP|Zufriedenheit/i.test(b)) || null,
        last_active: null,
        member_since: seller.memberSince,
        shoe_size: null,
        dress_size: null,
    };
}

/* ── URL scrape rows ─────────────────────────────────────────────────────── */

export function mapUrlScrape(card: CatalogCard, url: string, pageType: string, position: number): UrlScrapeRecord {
    const { price, original } = pricePair(card);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        item_id: card.adId,
        title: card.title,
        current_price: price,
        original_price: original,
        brand: null,
        size: card.tags.find((t) => !/Versand|Direkt kaufen|Gesucht|OK/i.test(t)) ?? null,
        likes_count: null,
        seller_username: null,
        is_buy_now: card.tags.some((t) => /Direkt kaufen/i.test(t)),
        is_wanted: wantedTag(card.tags, card),
        data: {},
        position,
        item_url: listingUrl(card),
    };
}
