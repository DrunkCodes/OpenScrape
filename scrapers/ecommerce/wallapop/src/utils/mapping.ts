import type {
    ListingSearchRecord, ListingDetailsRecord, ClosetListingsRecord,
    SellerProfileRecord, SoldHistoryRecord, UrlScrapeRecord,
} from '../types.js';
import { firstNumber } from './wallapopClient.js';

export function nowIso(): string { return new Date().toISOString(); }

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

/** "Sin estrenar" / "Nuevo" style condition text; falls back to the raw value. */
const CONDITION_MAP: Record<string, string> = {
    un_worn: 'New Without Tags',
    as_good_as_new: 'Like New',
    good: 'Good',
    fair: 'Fair',
    for_parts_or_not_working: 'For Parts',
    new: 'New',
};

function conditionOf(raw: unknown): string | null {
    const value = s(raw);
    if (!value) return null;
    return CONDITION_MAP[value] ?? value;
}

function itemUrlFrom(slug: string | null, id: string | null): string {
    if (slug) return `https://es.wallapop.com/item/${slug}`;
    if (id) return `https://es.wallapop.com/item/${id}`;
    return 'https://es.wallapop.com/';
}

/** Common product attributes shared by feed and page payloads. */
function attributes(item: Record<string, unknown>): {
    brand: string | null; size: string | null; condition: string | null; color: string | null;
} {
    const ta = obj(item.type_attributes) ?? obj(item.typeAttributes);
    const pick = (k: string): string | null => {
        const a = obj(ta?.[k]);
        return s(a?.text) ?? s(a?.value);
    };
    return {
        brand: pick('brand'),
        size: pick('size'),
        condition: conditionOf(ta?.condition ? obj(ta.condition)?.value : null) ?? pick('condition'),
        color: pick('color'),
    };
}

/** Category chain: taxonomy array or page taxonomies. */
function taxonomyOf(item: Record<string, unknown>): { category: string | null; department: string | null; subcategory: string | null } {
    let taxo = arr(item.taxonomy);
    if (!taxo.length) taxo = arr(item.taxonomies);
    const names = taxo.map((t) => s(obj(t)?.name)).filter((x): x is string => !!x);
    return {
        department: names[0] ?? null,
        category: names[names.length - 1] ?? null,
        subcategory: names.length > 2 ? names[1] : null,
    };
}

function flagsOf(item: Record<string, unknown>): { isSold: boolean; isReserved: boolean } {
    const flags = obj(item.flags);
    const reserved = obj(item.reserved);
    const isSold = flags?.sold === true || item.deprecated === true;
    const isReserved = flags?.reserved === true || reserved?.flag === true;
    return { isSold, isReserved: isReserved === true };
}

function shippingOf(item: Record<string, unknown>): { freeShipping: boolean | null } {
    const shipping = obj(item.shipping);
    if (!shipping) return { freeShipping: null };
    return { freeShipping: typeof shipping.user_allows_shipping === 'boolean' ? shipping.user_allows_shipping : null };
}

function priceInfo(item: Record<string, unknown>): { price: number | null; currency: string | null; retail: number | null; discount: number | null } {
    const priceRec = obj(item.price);
    const cash = obj(priceRec?.cash);
    const price = firstNumber(cash?.amount, priceRec?.amount, item.price);
    const currency = s(cash?.currency) ?? s(priceRec?.currency) ?? 'EUR';
    const retailRaw = item.retailPrice ?? item.retail_price;
    const retail = firstNumber(retailRaw);
    const discount = price != null && retail != null && retail > price
        ? Math.round((1 - price / retail) * 100)
        : null;
    return { price, currency, retail, discount };
}

function createdAtOf(item: Record<string, unknown>): string | null {
    const raw = item.created_at ?? item.createdDate ?? item.creation_date ?? item.registerDate;
    if (typeof raw === 'number') return new Date(raw).toISOString();
    return s(raw);
}

function updatedAtOf(item: Record<string, unknown>): string | null {
    const raw = item.modified_at ?? item.modifiedDate ?? item.modified_date;
    if (typeof raw === 'number') return new Date(raw).toISOString();
    return s(raw);
}

function cityOf(item: Record<string, unknown>): string | null {
    const loc = obj(item.location);
    return s(loc?.city) ?? (typeof item.location === 'string' ? s(item.location) : null);
}

function hashtagsOf(item: Record<string, unknown>): string[] {
    const h = obj(item.hashtags);
    const values = arr(h?.values);
    return values.map((v) => s(v)).filter((x): x is string => !!x);
}

/* ── Search ───────────────────────────────────────────────── */

export function mapSearchItem(item: Record<string, unknown>, position: number): ListingSearchRecord {
    const id = s(item.id);
    const slug = s(item.web_slug) ?? s(item.slug);
    const url = itemUrlFrom(slug, id);
    const { price, currency } = priceInfo(item);
    const attrs = attributes(item);
    const taxo = taxonomyOf(item);
    const { isSold, isReserved } = flagsOf(item);
    const { freeShipping } = shippingOf(item);
    const images = arr(item.images);
    const created = createdAtOf(item);
    const updated = updatedAtOf(item);
    const bumpType = s(obj(item.bump)?.type);
    const mainImage = images.length
        ? s(obj(obj(images[0])?.urls)?.big) ?? s(obj(obj(images[0])?.urls)?.medium)
        : null;

    return {
        featureType: 'listing_search', scrapedAt: nowIso(), url,
        item_id: id, item_url: url,
        title: s(item.title),
        description: s(item.description)?.slice(0, 280) || null,
        main_image_url: mainImage,
        additional_image_urls: images.slice(1).map((img) =>
            s(obj(obj(img)?.urls)?.big) ?? s(obj(obj(img)?.urls)?.medium)).filter((x): x is string => !!x),
        status: isSold ? 'sold' : isReserved ? 'reserved' : 'available',
        slug,
        current_price: price,
        original_price: null,
        currency,
        discount_percentage: null,
        price_drop_amount: null,
        shipping_discount: null,
        free_shipping: freeShipping,
        brand: attrs.brand,
        size: attrs.size,
        condition: attrs.condition,
        category: taxo.category,
        department: taxo.department,
        subcategory: taxo.subcategory,
        color: attrs.color,
        style_tags: hashtagsOf(item),
        material: null,
        created_at: created,
        updated_at: updated,
        scraped_at: nowIso(),
        likes_count: null,
        views_count: null,
        is_sold: isSold,
        is_reserved: isReserved,
        seller_username: null,
        seller_id: s(item.user_id),
        seller_display_name: null,
        seller_avatar_url: null,
        seller_rating: null,
        seller_love_notes_count: null,
        seller_items_sold: null,
        seller_closet_size: null,
        seller_location: cityOf(item),
        seller_verified: null,
        seller_member_since: null,
        is_nwt: attrs.condition === 'New Without Tags' ? true : attrs.condition ? false : null,
        is_handmade: null,
        is_vintage: null,
        is_promoted: bumpType != null && bumpType !== 'none',
        is_shippable: obj(item.shipping)?.item_is_shippable === true,
        position,
        detailsFetched: false,
    };
}

/* ── Listing detail (catalog record + page payload layered) ── */

export function mapListingDetail(
    core: Record<string, unknown>,
    page: Record<string, unknown> | null,
    sellerPage: Record<string, unknown> | null,
    url: string,
): ListingDetailsRecord {
    const id = s(core.id);
    const slug = s(core.slug) ?? s(core.web_slug) ?? s(page && obj(page.item)?.slug);
    const pageItem = page ? obj(page.item) ?? {} : {};
    const { price, currency, retail, discount } = priceInfo(core);
    const attrs = attributes(core);
    const taxo = taxonomyOf(core);
    const { isSold, isReserved } = flagsOf(core);
    const images = arr(core.images);
    const created = createdAtOf(core);
    const updated = updatedAtOf(core);
    const counters = obj(core.counters) ?? {};
    const views = firstNumber(core.views, pageItem.views, counters.views);
    const favorites = firstNumber(core.favorites, pageItem.favorites, counters.favorites);
    const bumpType = s(obj(core.bump)?.type);

    const sellerStats = obj(sellerPage?.stats) ?? obj(sellerPage ? obj(sellerPage)?.stats : undefined);
    const sellerCounters = obj(sellerStats?.counters) ?? obj((sellerPage as Record<string, unknown> | undefined)?.counters);
    const sellerLocation = obj(sellerPage?.location);

    let timeSince: string | null = null;
    if (created) {
        const ts = new Date(created).getTime();
        if (Number.isFinite(ts)) {
            const d = Math.floor((Date.now() - ts) / 86400000);
            timeSince = d > 30 ? `${Math.floor(d / 30)} months` : `${d} days`;
        }
    }

    return {
        featureType: 'listing_details', scrapedAt: nowIso(), url,
        item_id: id, item_url: url,
        title: s(core.title) ?? s(obj(core.title)?.original) ?? s(pageItem.title as string),
        description: s(core.description) ?? s(obj(core.description)?.original),
        main_image_url: images.length
            ? s(obj(obj(images[0])?.urls)?.big) ?? s(obj(obj(images[0])?.urls)?.medium)
            : null,
        additional_image_urls: images.slice(1).map((img) =>
            s(obj(obj(img)?.urls)?.big) ?? s(obj(obj(img)?.urls)?.medium)).filter((x): x is string => !!x),
        status: isSold ? 'sold' : isReserved ? 'reserved' : 'available',
        slug,
        current_price: price,
        original_price: retail,
        currency,
        discount_percentage: discount,
        price_drop_amount: retail != null && price != null && retail > price ? Math.round((retail - price) * 100) / 100 : null,
        free_shipping: obj(core.shipping)?.user_allows_shipping === true,
        brand: attrs.brand ?? s(pageItem.brand as string),
        size: attrs.size,
        condition: attrs.condition ?? s(obj(pageItem.condition)?.text),
        category: taxo.category,
        department: taxo.department,
        subcategory: taxo.subcategory,
        color: attrs.color,
        style_tags: hashtagsOf(core),
        material: null,
        item_specifics: null,
        quantity_available: firstNumber(pageItem.stock),
        created_at: created,
        updated_at: updated,
        time_since_listed: timeSince,
        is_newly_listed: created
            ? Number.isFinite(new Date(created).getTime())
                ? (Date.now() - new Date(created).getTime()) < 7 * 86400000
                : null
            : null,
        likes_count: favorites,
        views_count: views,
        is_sold: isSold,
        is_reserved: isReserved,
        seller_username: s(sellerPage?.microName),
        seller_id: s((obj(core.user))?.id) ?? s(sellerPage?.id),
        seller_display_name: s(sellerPage?.microName),
        seller_avatar_url: s(sellerPage?.avatarImage),
        seller_location: s(sellerLocation?.city) ?? s(sellerPage?.location as string),
        seller_rating: firstNumber(sellerStats?.ratingAverage),
        seller_love_notes_count: firstNumber(sellerStats?.ratings ? obj(sellerStats.ratings)?.reviews : null),
        seller_items_sold: firstNumber(sellerCounters?.sold, sellerCounters?.sells),
        seller_closet_size: firstNumber(sellerCounters?.publish),
        seller_verified: sellerPage?.verified === true,
        seller_member_since: (() => {
            const raw = sellerPage?.registerDate;
            return typeof raw === 'number' ? new Date(raw).toISOString() : s(raw);
        })(),
        item_location: cityOf(core),
        ships_from: cityOf(core),
        is_shippable: obj(core.shipping)?.item_is_shippable === true,
        is_nwt: attrs.condition === 'New Without Tags' ? true : attrs.condition ? false : null,
        is_handmade: null,
        is_vintage: null,
        is_promoted: bumpType != null && bumpType !== 'none' || pageItem.flags ? obj(pageItem.flags)?.bumped === true : null,
        hashtags: hashtagsOf(core),
    };
}

/* ── Closet ────────────────────────────────────────────────── */

export function mapClosetItem(item: Record<string, unknown>, sellerUsername: string, position: number): ClosetListingsRecord {
    const id = s(item.id);
    const slug = s(item.web_slug) ?? s(item.slug);
    const url = itemUrlFrom(slug, id);
    const { price, currency } = priceInfo(item);
    const attrs = attributes(item);
    const taxo = taxonomyOf(item);
    const { isSold, isReserved } = flagsOf(item);
    const images = arr(item.images);

    return {
        featureType: 'closet_listings', scrapedAt: nowIso(), url,
        seller_username: sellerUsername,
        item_id: id, item_url: url,
        title: s(item.title),
        description: s(item.description)?.slice(0, 280) || null,
        main_image_url: images.length
            ? s(obj(obj(images[0])?.urls)?.big) ?? s(obj(obj(images[0])?.urls)?.medium)
            : null,
        additional_image_urls: images.slice(1).map((img) =>
            s(obj(obj(img)?.urls)?.big) ?? s(obj(obj(img)?.urls)?.medium)).filter((x): x is string => !!x),
        status: isSold ? 'sold' : isReserved ? 'reserved' : 'available',
        current_price: price, original_price: null, currency, discount_percentage: null,
        free_shipping: obj(item.shipping)?.item_is_shippable === true,
        brand: attrs.brand, size: attrs.size, condition: attrs.condition, color: attrs.color,
        category: taxo.category, department: taxo.department,
        likes_count: null,
        created_at: createdAtOf(item),
        is_sold: isSold,
        is_reserved: isReserved,
        is_shippable: obj(item.shipping)?.item_is_shippable === true,
        position,
    };
}

/* ── Profile ───────────────────────────────────────────────── */

export function mapUserProfile(
    data: Record<string, unknown>,
    page: Record<string, unknown> | null,
    username: string,
    url: string,
): SellerProfileRecord {
    const stats = obj(data.stats) ?? obj(page?.userStats);
    const counters = obj(stats?.counters);
    const location = obj(data.location) ?? obj(page?.location);
    const avatar = obj(data.image)?.urls_by_size ? obj(obj(data.image)?.urls_by_size) : null;

    return {
        featureType: 'seller_profile', scrapedAt: nowIso(), url,
        seller_username: username,
        seller_id: s(data.id),
        display_name: s(data.micro_name) ?? s(data.microName) ?? username,
        full_name: s(data.micro_name) ?? s(data.microName),
        bio: null,
        followers: firstNumber(obj(page?.userCover)?.followers),
        total_sales: firstNumber(counters?.sells, counters?.sold),
        total_listings: firstNumber(counters?.publish, page && arr(page.publishedItems).length),
        rating: firstNumber(stats?.ratingAverage),
        love_notes_count: firstNumber(stats?.ratings ? obj(stats.ratings)?.reviews : null),
        avatar_url: avatar
            ? s(avatar.large) ?? s(avatar.medium) ?? s(avatar.original)
            : s(data.avatarImage) ?? s(data.image as string),
        city: s(location?.city),
        state: s(location?.region) ?? s(location?.region2),
        is_verified: data.verified === true,
        is_top_seller: data.is_top_profile === true || data.isTopProfile === true,
        seller_type: s(data.seller_type as string) ?? s(obj(data.seller_type)?.type) ?? s(data.sellerType as string),
        member_since: (() => {
            const raw = data.register_date ?? data.registerDate;
            return typeof raw === 'number' ? new Date(raw).toISOString() : s(raw);
        })(),
        profile_url: s(data.url_share) ?? s(data.urlShare) ?? url,
    };
}

/* ── Sold comps (closest equivalent: catalog state + seller counters) ── */

export function mapSoldItem(
    item: Record<string, unknown>,
    sellerUsername: string,
    position: number,
    sellerItemsSold: number | null,
): SoldHistoryRecord {
    const id = s(item.id);
    const slug = s(item.web_slug) ?? s(item.slug);
    const url = itemUrlFrom(slug, id);
    const { price, currency } = priceInfo(item);
    const attrs = attributes(item);
    const { isSold, isReserved } = flagsOf(item);
    const images = arr(item.images);

    return {
        featureType: 'sold_history', scrapedAt: nowIso(), url,
        seller_username: sellerUsername,
        item_id: id, item_url: url,
        title: s(item.title),
        description: s(item.description)?.slice(0, 280) || null,
        main_image_url: images.length
            ? s(obj(obj(images[0])?.urls)?.big) ?? s(obj(obj(images[0])?.urls)?.medium)
            : null,
        additional_image_urls: images.slice(1).map((img) =>
            s(obj(obj(img)?.urls)?.big) ?? s(obj(obj(img)?.urls)?.medium)).filter((x): x is string => !!x),
        current_price: price, original_price: null, currency, discount_percentage: null,
        brand: attrs.brand, size: attrs.size, condition: attrs.condition, color: attrs.color,
        likes_count: null,
        created_at: createdAtOf(item),
        sold_at: updatedAtOf(item),
        status: isSold ? 'sold' : isReserved ? 'reserved' : 'available',
        is_reserved: isReserved,
        seller_items_sold: sellerItemsSold,
        position,
    };
}

/* ── URL scrape ───────────────────────────────────────────── */

export function mapUrlScrape(data: Record<string, unknown>, url: string): UrlScrapeRecord {
    const { price } = priceInfo(data);
    const attrs = attributes(data);
    return {
        featureType: 'scrape_by_url', scrapedAt: nowIso(), url, pageType: 'listing',
        item_id: s(data.id) || s(data.productID),
        title: s(data.name) || s(data.title) || s(obj(data.title)?.original),
        current_price: price,
        original_price: firstNumber(data.retailPrice, data.retail_price, data.original_price),
        brand: attrs.brand,
        size: attrs.size,
        likes_count: firstNumber(data.favorites, data.favorites_count),
        seller_username: s(obj(data.user)?.microName) ?? s(obj(data.user)?.micro_name) ?? s(data.seller_username),
        data: {},
    };
}
