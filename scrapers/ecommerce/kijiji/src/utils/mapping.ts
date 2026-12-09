import type {
    ListingSearchRecord, ListingDetailsRecord, ClosetListingsRecord,
    SellerProfileRecord, SoldHistoryRecord, UrlScrapeRecord, ItemStatus,
} from '../types.js';
import { categoryPathForId } from './categoryTree.js';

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
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

/** Kijiji amounts are minor units (cents); normalize to major units. */
function centsToMajor(v: unknown): number | null {
    const n = parseNumber(v);
    return n != null ? Math.round(n) / 100 : null;
}

const SOLD_STATUSES = new Set(['SOLD', 'SOLD_ON_KIJIJI', 'EXPIRED', 'DELETED', 'ADMIN_DELETED', 'USER_DELETED', 'SYSTEM_DELETED']);
const AVAILABLE_STATUSES = new Set(['ACTIVE', 'ACTIVE_DELAYED', 'ACTIVE_EXPIRED', 'ACTIVE_PENDING_HOLD', 'CREATED']);

function statusFrom(v: unknown): ItemStatus {
    const raw = s(v)?.toUpperCase();
    if (!raw) return null;
    if (SOLD_STATUSES.has(raw)) return 'sold';
    if (AVAILABLE_STATUSES.has(raw)) return 'available';
    if (raw === 'ON_HOLD' || raw === 'HOLD' || raw === 'PENDING') return 'reserved';
    return null;
}

function priceNode(item: Record<string, unknown>): { price: number | null; original: number | null; currency: string | null; type: string | null } {
    const p = obj(item.price) ?? obj(obj(item.attributes)?.price);
    const type = s(p?.type);
    if (type === 'FIXED' || type === 'CONTACT' || type === 'GIVE_AWAY' || type === 'SWAP_TRADE' || type === 'OFFER' || type === 'FREE' || type === 'MAKE_OFFER') {
        const price = centsToMajor(p?.amount);
        const original = centsToMajor(p?.originalAmount);
        const discount = (price != null && original != null && original > price)
            ? Math.round((1 - price / original) * 100)
            : null;
        const drop = (price != null && original != null && original > price)
            ? Math.round((original - price) * 100) / 100
            : null;
        return {
            price: type === 'GIVE_AWAY' ? 0 : price,
            original,
            currency: s(p?.currency) ?? 'CAD',
            type: type === 'CONTACT' ? 'contact_seller' : type === 'GIVE_AWAY' ? 'give_away' : type === 'SWAP_TRADE' ? 'swap_trade' : type === 'OFFER' ? 'make_offer' : type === 'FREE' ? 'free' : 'fixed',
            ...{ discount, drop },
        };
    }
    return { price: null, original: null, currency: s(p?.currency) ?? 'CAD', type: type ? type.toLowerCase() : null };
}

function attrAll(item: Record<string, unknown>): Array<{ name: string | null; values: string[] }> {
    const attributes = obj(item.attributes);
    const all = arr(attributes?.all);
    return all.map((a) => {
        const rec = obj(a) ?? {};
        const canonical = s(rec.canonicalName);
        const display = s(rec.name);
        const values = arr(rec.canonicalValues ?? rec.values).map((x) => s(x)).filter((x): x is string => !!x);
        return { name: display ?? canonical, values };
    });
}

/** Canonical attribute lookup: brand, size, condition, colour, material. */
function canonicalAttributes(item: Record<string, unknown>) {
    const attrs = attrAll(item);
    const find = (canonical: string): string[] | null => {
        const hit = attrs.find((a) => a.name && a.name.toLowerCase().replace(/[^a-z]/g, '') === canonical);
        return hit && hit.values.length ? hit.values : null;
    };
    const sizeList = find('size') ?? find('sizecanvas') ?? find('womenssize') ?? find('menssize');
    const colorList = find('colour') ?? find('color');
    return {
        brand: find('brand')?.[0] ?? null,
        size: sizeList?.[0] ?? null,
        condition: find('condition')?.[0] ?? null,
        color: colorList?.[0] ?? null,
        colors: colorList,
        material: find('material')?.[0] ?? null,
        styleTags: find('style') ?? find('styles'),
    };
}

function images(item: Record<string, unknown>): { main: string | null; all: string[] } {
    const urls = arr(item.imageUrls).map((u) => s(u)).filter((u): u is string => !!u);
    const main = urls[0] ?? null;
    return { main, all: urls };
}

function locationText(item: Record<string, unknown>): string | null {
    const loc = obj(item.location);
    return s(loc?.name) ?? s(loc?.address);
}

function categoryPath(item: Record<string, unknown>): { category_id: string | null; category_path: string | null } {
    const idRaw = item.categoryId;
    const categoryId = idRaw != null ? String(idRaw) : null;
    return { category_id: categoryId, category_path: categoryPathForId(categoryId) };
}

function posterInfo(item: Record<string, unknown>) {
    const p = obj(item.posterInfo);
    return {
        id: s(p?.posterId),
        verified: typeof p?.verified === 'boolean' ? p.verified : null,
        sellerType: s(p?.sellerType),
        rating: parseNumber(p?.rating),
    };
}

/* ── Search card ─────────────────────────────────────────────────────────── */

export function mapSearchItem(item: Record<string, unknown>, position: number): ListingSearchRecord {
    const id = s(item.id);
    const url = s(item.url) ?? (id ? `https://www.kijiji.ca/v-${id}` : 'https://www.kijiji.ca/');
    const { main, all: imgUrls } = images(item);
    const price = priceNode(item);
    const attrs = canonicalAttributes(item);
    const cat = categoryPath(item);
    const poster = posterInfo(item);
    const flags = obj(item.flags) ?? {};
    const isSold = statusFrom(item.status) === 'sold';
    const activatedAt = s(item.activationDate);
    const activatedTs = activatedAt ? new Date(activatedAt).getTime() : NaN;
    const isNewlyListed = Number.isFinite(activatedTs)
        ? (Date.now() - activatedTs) < 7 * 86400000
        : null;
    const postedAgeDays = Number.isFinite(activatedTs) ? Math.floor((Date.now() - activatedTs) / 86400000) : null;
    const description = s(item.description)?.slice(0, 300) ?? null;

    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url,
        item_id: id,
        item_url: url,
        title: s(item.title),
        description,
        main_image_url: main,
        additional_image_urls: imgUrls,
        status: statusFrom(item.status),
        current_price: price.price,
        original_price: price.original,
        currency: price.currency,
        discount_percentage: (price as { discount?: number | null }).discount ?? null,
        price_drop_amount: (price as { drop?: number | null }).drop ?? null,
        price_type: price.type,
        free_shipping: null,
        accepts_offers: price.type === 'make_offer' ? true : null,
        brand: attrs.brand,
        size: attrs.size,
        condition: attrs.condition,
        category: cat.category_path,
        category_id: cat.category_id,
        category_path: cat.category_path,
        department: null,
        subcategory: null,
        color: attrs.color,
        style_tags: attrs.styleTags ?? [],
        material: attrs.material,
        created_at: activatedAt,
        updated_at: s(item.sortingDate),
        scraped_at: nowIso(),
        likes_count: null,
        views_count: null,
        comments_count: null,
        is_sold: isSold,
        is_price_dropped: flags.priceDrop === true ? true : (flags.priceDrop === false ? false : null),
        is_newly_listed: isNewlyListed,
        posted_age_days: postedAgeDays,
        seller_username: poster.id,
        seller_id: poster.id,
        seller_verified: poster.verified,
        seller_location: locationText(item),
        is_featured: flags.showcase === true,
        is_top_ad: flags.topAd === true,
        has_image: main != null,
        is_private_seller: poster.sellerType ? poster.sellerType === 'FSBO' : null,
        position,
        detailsFetched: false,
    };
}

/* ── Listing details ─────────────────────────────────────────────────────── */

export function mapListingDetail(item: Record<string, unknown>, url: string): ListingDetailsRecord {
    const id = s(item.id);
    const { main, all: imgUrls } = images(item);
    const price = priceNode(item);
    const attrs = canonicalAttributes(item);
    const cat = categoryPath(item);
    const poster = posterInfo(item);
    const flags = obj(item.flags) ?? {};
    const metrics = obj(item.metrics) ?? {};
    const specifics: Record<string, string[]> = {};
    for (const a of attrAll(item)) {
        if (a.name && a.values.length) specifics[a.name] = a.values;
    }
    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url,
        item_id: id,
        item_url: url,
        title: s(item.title),
        description: s(item.description),
        main_image_url: main,
        additional_image_urls: imgUrls,
        status: statusFrom(item.status),
        current_price: price.price,
        original_price: price.original,
        currency: price.currency,
        discount_percentage: (price as { discount?: number | null }).discount ?? null,
        price_drop_amount: (price as { drop?: number | null }).drop ?? null,
        price_type: price.type,
        brand: attrs.brand,
        size: attrs.size,
        condition: attrs.condition,
        category: cat.category_path,
        category_id: cat.category_id,
        category_path: cat.category_path,
        department: null,
        subcategory: null,
        color: attrs.color,
        style_tags: attrs.styleTags ?? [],
        material: attrs.material,
        item_specifics: Object.keys(specifics).length ? specifics : null,
        created_at: s(item.activationDate),
        updated_at: s(item.sortingDate),
        end_date: s(item.endDate),
        likes_count: null,
        views_count: parseNumber(metrics.views),
        is_sold: statusFrom(item.status) === 'sold',
        image_count: typeof item.imageCount === 'number' ? item.imageCount : imgUrls.length,
        seller_username: poster.id,
        seller_id: poster.id,
        seller_verified: poster.verified,
        seller_type: poster.sellerType,
        seller_location: locationText(item),
        is_featured: flags.showcase === true,
        is_top_ad: flags.topAd === true,
        is_highlight: flags.highlight === true,
        has_video: typeof item.youtubeVideoId === 'string' && item.youtubeVideoId.length > 0,
        is_private_seller: poster.sellerType ? poster.sellerType === 'FSBO' : null,
    };
}

/* ── Seller inventory (closet) ───────────────────────────────────────────── */

export function mapSellerListing(item: Record<string, unknown>, sellerId: string, position: number): ClosetListingsRecord {
    const id = s(item.id);
    const url = s(item.url) ?? (id ? `https://www.kijiji.ca/v-${id}` : 'https://www.kijiji.ca/');
    const { main, all: imgUrls } = images(item);
    const price = priceNode(item);
    const attrs = canonicalAttributes(item);
    const cat = categoryPath(item);
    return {
        featureType: 'closet_listings',
        scrapedAt: nowIso(),
        url,
        seller_username: sellerId,
        seller_id: sellerId,
        item_id: id,
        item_url: url,
        title: s(item.title),
        main_image_url: main,
        additional_image_urls: imgUrls,
        current_price: price.price,
        original_price: price.original,
        currency: price.currency,
        price_type: price.type,
        brand: attrs.brand,
        size: attrs.size,
        condition: attrs.condition,
        category: cat.category_path,
        category_id: cat.category_id,
        category_path: cat.category_path,
        location: locationText(item),
        status: statusFrom(item.status),
        created_at: s(item.activationDate) ?? s(item.sortingDate),
        is_sold: statusFrom(item.status) === 'sold',
        position,
    };
}

/* ── Seller profile ──────────────────────────────────────────────────────── */

export function mapSellerProfile(
    data: Record<string, unknown>,
    reviews: Record<string, unknown> | null,
    requestedId: string,
): SellerProfileRecord {
    const path = s(data.profilePath);
    const reviewsSummary = reviews ?? {};
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: path ? `https://www.kijiji.ca${path}` : `https://www.kijiji.ca/o-profile/${requestedId}`,
        seller_username: s(data.id) ?? requestedId,
        seller_id: s(data.id) ?? requestedId,
        display_name: s(data.name),
        seller_type: s(data.userType),
        total_listings: typeof data.numberOfListings === 'number' ? data.numberOfListings : null,
        profile_url: path ? `https://www.kijiji.ca${path}` : null,
        avatar_url: s(data.imageUrl),
        is_verified: typeof data.verified === 'boolean' ? data.verified : null,
        reply_rate: null,
        responsiveness: null,
        member_since: s(data.memberSince),
        rating: parseNumber(reviewsSummary.sumScore),
        total_reviews: parseNumber(reviewsSummary.totalReviews),
        location: null,
    };
}

/* ── Sold comps (ended inventory snapshot) ───────────────────────────────── */

export function mapSoldItem(item: Record<string, unknown>, sellerId: string, position: number): SoldHistoryRecord {
    const id = s(item.id);
    const url = s(item.url) ?? (id ? `https://www.kijiji.ca/v-${id}` : 'https://www.kijiji.ca/');
    const { main } = images(item);
    const price = priceNode(item);
    const attrs = canonicalAttributes(item);
    const cat = categoryPath(item);
    const status = statusFrom(item.status);
    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url,
        seller_username: sellerId,
        seller_id: sellerId,
        item_id: id,
        item_url: url,
        title: s(item.title),
        main_image_url: main,
        current_price: price.price,
        original_price: price.original,
        currency: price.currency,
        price_type: price.type,
        brand: attrs.brand,
        size: attrs.size,
        condition: attrs.condition,
        category: cat.category_path,
        category_id: cat.category_id,
        category_path: cat.category_path,
        status: s(item.status) ?? (status ?? 'unknown'),
        created_at: s(item.activationDate),
        sold_at: SOLD_STATUSES.has(String(item.status ?? '')) ? s(item.sortingDate) : null,
        position,
    };
}

/* ── URL scrape ──────────────────────────────────────────────────────────── */

export function mapUrlScrape(item: Record<string, unknown>, url: string, pageType: string): UrlScrapeRecord {
    const id = s(item.id);
    const price = priceNode(item);
    const attrs = canonicalAttributes(item);
    const poster = posterInfo(item);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        item_id: id,
        item_url: s(item.url) ?? null,
        title: s(item.title),
        current_price: price.price,
        original_price: price.original,
        currency: price.currency,
        brand: attrs.brand,
        size: attrs.size,
        location: locationText(item),
        seller_username: poster.id,
        seller_id: poster.id,
        is_sold: statusFrom(item.status) === 'sold',
    };
}
