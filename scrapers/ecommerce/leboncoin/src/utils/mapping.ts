import type {
    ListingSearchRecord, ListingDetailsRecord, StoreInventoryRecord,
    SellerProfileRecord, UrlScrapeRecord, PriceChangedRecord,
} from '../types.js';
import { firstNumber, adUrlFor } from './leboncoinClient.js';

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

/* ── Shared field extractors ──────────────────────────────── */

function priceOf(ad: Record<string, unknown>): { price: number | null; currency: string } {
    const cents = firstNumber(ad.price_cents);
    const priceArr = arr(ad.price);
    const price = firstNumber(cents != null ? cents / 100 : undefined, priceArr[0]) ?? null;
    return { price, currency: 'EUR' };
}

function imagesOf(ad: Record<string, unknown>): { main: string | null; rest: string[]; count: number | null } {
    const images = obj(ad.images);
    const urls = arr(images?.urls).map((u) => s(u)).filter((x): x is string => !!x);
    const large = arr(images?.urls_large).map((u) => s(u)).filter((x): x is string => !!x);
    const gallery = large.length ? large : urls;
    return {
        main: gallery[0] ?? s(images?.thumb_url) ?? s(images?.small_url),
        rest: gallery.slice(1),
        count: firstNumber(images?.nb_images),
    };
}

function locationOf(ad: Record<string, unknown>): {
    city: string | null; zipcode: string | null; department: string | null;
    departmentCode: string | null; region: string | null; lat: number | null; lng: number | null;
} {
    const loc = obj(ad.location) ?? {};
    return {
        city: s(loc.city),
        zipcode: s(loc.zipcode),
        department: s(loc.region_name) ? s(loc.department_name) : s(loc.department_name),
        departmentCode: s(loc.department_id),
        region: s(loc.region_name),
        lat: firstNumber(loc.lat),
        lng: firstNumber(loc.lng),
    };
}

function attributesOf(ad: Record<string, unknown>): {
    attributes: Record<string, string>;
    labels: Record<string, string>;
} {
    const attributes: Record<string, string> = {};
    const labels: Record<string, string> = {};
    for (const raw of arr(ad.attributes)) {
        const a = obj(raw);
        const key = s(a?.key);
        if (!key) continue;
        const valueLabel = s(a?.value_label);
        const value = s(a?.value) ?? valueLabel;
        if (value != null && value.length <= 500) attributes[key] = value;
        const keyLabel = s(a?.key_label);
        if (keyLabel && valueLabel) labels[keyLabel] = valueLabel;
    }
    return { attributes, labels };
}

function sellerOf(ad: Record<string, unknown>): {
    name: string | null; id: string | null; storeId: string | null;
    type: string | null; siren: string | null;
} {
    const owner = obj(ad.owner) ?? {};
    return {
        name: s(owner.name),
        id: s(owner.user_id),
        storeId: s(owner.store_id),
        type: s(owner.type),
        siren: s(owner.siren),
    };
}

function isNewlyListed(firstPublished: string | null): boolean | null {
    if (!firstPublished) return null;
    const ts = Date.parse(firstPublished.replace(' ', 'T'));
    if (!Number.isFinite(ts)) return null;
    return Date.now() - ts < 24 * 3600 * 1000;
}

function promotedOf(ad: Record<string, unknown>): boolean | null {
    const options = obj(ad.options);
    if (!options) return null;
    return options.booster === true || options.sub_toplist === true || options.highlight === true
        || options.continuous_top_ads === true || options.gallery === true;
}

function baseSearchFields(ad: Record<string, unknown>, position: number) {
    const id = s(ad.list_id) ?? firstNumber(ad.list_id)?.toString() ?? null;
    const categorySlug = adUrlSlug(ad.url);
    const { price, currency } = priceOf(ad);
    const imgs = imagesOf(ad);
    const loc = locationOf(ad);
    const seller = sellerOf(ad);
    const firstPublished = s(ad.first_publication_date);
    const { attributes, labels } = attributesOf(ad);

    return {
        ad_id: id,
        ad_url: s(ad.url) ?? (id ? adUrlFor(id, categorySlug) : null),
        title: s(ad.subject),
        description: s(ad.body)?.slice(0, 400) || null,
        main_image_url: imgs.main,
        additional_image_urls: imgs.rest,
        image_count: imgs.count,
        status: s(ad.status),
        current_price: price,
        currency,
        category_id: s(ad.category_id),
        category_name: s(ad.category_name),
        ad_type: s(ad.ad_type),
        first_publication_date: firstPublished,
        index_date: s(ad.index_date),
        is_newly_listed: isNewlyListed(firstPublished),
        location_city: loc.city,
        location_zipcode: loc.zipcode,
        location_department: loc.department,
        location_department_code: loc.departmentCode,
        location_region: loc.region,
        location_lat: loc.lat,
        location_lng: loc.lng,
        seller_name: seller.name,
        seller_id: seller.id,
        seller_store_id: seller.storeId,
        seller_type: seller.type,
        seller_siren: seller.siren,
        seller_has_phone: ad.has_phone === true,
        favorites_count: firstNumber(obj(ad.counters)?.favorites),
        is_promoted: promotedOf(ad),
        is_urgent: obj(ad.options)?.urgent === true,
        is_shippable: null as boolean | null,
        attributes,
        attribute_labels: Object.keys(labels).length ? labels : null,
        position,
    };
}

/** Category slug from an /ad/<slug>/<id> URL. */
function adUrlSlug(url: unknown): string | null {
    const u = s(url);
    if (!u) return null;
    const m = u.match(/\/ad\/([a-z0-9_]+)\/\d+/i);
    return m ? m[1] : null;
}

/* ── Search ───────────────────────────────────────────────── */

export function mapSearchItem(
    ad: Record<string, unknown>,
    position: number,
    totals: { total: number | null; totalPro: number | null; totalPrivate: number | null; totalShippable: number | null },
    url: string,
): ListingSearchRecord {
    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url,
        ...baseSearchFields(ad, position),
        is_shippable: totals.totalShippable != null ? totals.totalShippable > 0 : null,
        search_total: totals.total,
        total_pro: totals.totalPro,
        total_private: totals.totalPrivate,
        detailsFetched: false,
    } as ListingSearchRecord;
}

/* ── Listing detail ───────────────────────────────────────── */

export function mapListingDetail(ad: Record<string, unknown>, url: string): ListingDetailsRecord {
    const base = baseSearchFields(ad, 0);
    const { attributes, labels } = attributesOf(ad);
    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url,
        ...base,
        description: s(ad.body),
        attributes,
        attribute_labels: Object.keys(labels).length ? labels : null,
    };
}

/** Merge full detail fields into an existing search row (enrich in place). */
export function enrichSearchRecord(
    base: ListingSearchRecord,
    detail: Record<string, unknown>,
): ListingSearchRecord {
    const { attributes, labels } = attributesOf(detail);
    return {
        ...base,
        description: s(detail.body)?.slice(0, 400) || base.description,
        attributes,
        attribute_labels: Object.keys(labels).length ? labels : base.attribute_labels,
        favorites_count: firstNumber(obj(detail.counters)?.favorites) ?? base.favorites_count,
        seller_has_phone: detail.has_phone === true,
        detailsFetched: true,
    };
}

/* ── Store inventory ──────────────────────────────────────── */

export function mapStoreAd(
    ad: Record<string, unknown>,
    storeName: string | null,
    url: string,
    position: number,
): StoreInventoryRecord {
    const { price, currency } = priceOf(ad);
    const imgs = imagesOf(ad);
    const loc = locationOf(ad);
    const id = s(ad.list_id) ?? firstNumber(ad.list_id)?.toString() ?? null;
    return {
        featureType: 'store_inventory',
        scrapedAt: nowIso(),
        url,
        store_name: storeName,
        ad_id: id,
        ad_url: s(ad.url) ?? (id ? adUrlFor(id, adUrlSlug(ad.url)) : null),
        title: s(ad.subject),
        main_image_url: imgs.main,
        additional_image_urls: imgs.rest,
        image_count: imgs.count,
        status: s(ad.status),
        current_price: price,
        currency,
        category_id: s(ad.category_id),
        category_name: s(ad.category_name),
        location_city: loc.city,
        location_zipcode: loc.zipcode,
        first_publication_date: s(ad.first_publication_date),
        position,
    };
}

/* ── Seller profile (pro storefront or private identity) ──── */

export function mapSellerProfile(
    data: Record<string, unknown> | null,
    fallbackName: string | null,
    url: string,
): SellerProfileRecord {
    const d = data ?? {};
    const owner = obj(d.owner) ?? {};
    const rating = obj(d.rating);
    const loc = obj(d.location) ?? {};
    const logo = obj(d.logo);
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url,
        store_name: s(d.online_store_name) ?? fallbackName,
        store_slogan: s(d.slogan),
        store_description: s(d.description)?.slice(0, 1000) || null,
        store_address: s(d.address) ?? s(loc.address),
        store_city: s(d.city) ?? s(loc.city),
        store_zipcode: s(d.zipcode) ?? s(loc.zipcode),
        store_opening_hours: s(d.opening_hours),
        store_website: s(d.website_url),
        store_logo_url: s(logo?.thumbnail) ?? s(logo?.large),
        store_rating: firstNumber(rating?.rating_value),
        store_rating_count: firstNumber(rating?.user_ratings_total),
        store_active_since: s(owner.activeSince),
        store_activity_sector: s(owner.activitySector) ?? s(owner.activity_sector),
        store_ads_total: firstNumber(d.ads_total),
        seller_id: s(owner.userId),
        seller_name: s(d.online_store_name) ?? fallbackName,
        seller_type: s(owner.userId) ? 'pro' : null,
        seller_siren: s(owner.siren),
    };
}

/* ── Price change (watchlist recheck) ─────────────────────── */

export function mapPriceChanged(opts: {
    adId: string;
    adUrl: string | null;
    detail: Record<string, unknown> | null;
    cardUrl: string | null;
    cardTitle: string | null;
    cardPrice: number | null;
    previousPrice: number | null;
    delisted: boolean;
}): PriceChangedRecord {
    const d = opts.detail ?? {};
    const { price, currency } = priceOf(d);
    const current = price ?? opts.cardPrice;
    const loc = locationOf(d);
    const seller = sellerOf(d);
    const change = opts.previousPrice != null && current != null
        ? Math.round((current - opts.previousPrice) * 100) / 100
        : null;
    const changePct = opts.previousPrice != null && current != null && opts.previousPrice > 0
        ? Math.round(((current - opts.previousPrice) / opts.previousPrice) * 1000) / 10
        : null;
    return {
        featureType: 'price_changed',
        scrapedAt: nowIso(),
        url: opts.adUrl ?? opts.cardUrl ?? `https://www.leboncoin.fr/ad/recherche/${opts.adId}`,
        ad_id: opts.adId,
        ad_url: opts.adUrl ?? opts.cardUrl,
        title: s(d.subject) ?? opts.cardTitle,
        current_price: current,
        currency,
        previous_price: opts.previousPrice,
        price_change: change,
        price_change_percent: changePct,
        status: s(d.status) ?? (opts.delisted ? 'delisted' : null),
        category_name: s(d.category_name),
        location_city: loc.city,
        seller_name: seller.name,
        seller_type: seller.type,
        first_publication_date: s(d.first_publication_date),
        is_delisted: opts.delisted,
    };
}

/* ── URL scrape ───────────────────────────────────────────── */

export function mapUrlScrape(ad: Record<string, unknown>, url: string): UrlScrapeRecord {
    const { price, currency } = priceOf(ad);
    const loc = locationOf(ad);
    const seller = sellerOf(ad);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType: 'listing',
        ad_id: s(ad.list_id) ?? firstNumber(ad.list_id)?.toString() ?? null,
        title: s(ad.subject),
        current_price: price,
        currency,
        category_name: s(ad.category_name),
        location_city: loc.city,
        seller_name: seller.name,
        seller_type: seller.type,
        first_publication_date: s(ad.first_publication_date),
        data: {},
    };
}
