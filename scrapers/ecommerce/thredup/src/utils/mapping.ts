import type {
    ListingSearchRecord, ListingDetailsRecord, ClosetListingsRecord,
    SellerProfileRecord, SoldHistoryRecord, UrlScrapeRecord, ItemStatus,
} from '../types.js';

export function nowIso(): string { return new Date().toISOString(); }

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

const NULLISH_TEXT = new Set(['none', 'n/a', 'na', 'null', 'unknown', 'not available']);

export function s(v: unknown): string | null {
    if (typeof v !== 'string') return null;
    const trimmed = v.trim();
    if (!trimmed) return null;
    // The marketplace publishes placeholder words in some optional fields.
    return NULLISH_TEXT.has(trimmed.toLowerCase()) ? null : trimmed;
}

function bool(v: unknown): boolean | null {
    return typeof v === 'boolean' ? v : null;
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : undefined;
}

function strArr(v: unknown): string[] {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
}

function numArr(v: unknown): number[] {
    return Array.isArray(v)
        ? v.map((x) => parseNumber(x)).filter((x): x is number => x !== null)
        : [];
}

/* ── Imagery ───────────────────────────────────────────────────────────── */

const IMAGE_BASE = 'https://cf-assets-thredup.thredup.com/assets';

function imageUrl(photoNumber: string): string {
    return `${IMAGE_BASE}/${photoNumber}/xlarge.jpg`;
}

function photoNumbers(item: Record<string, unknown>): string[] {
    const direct = strArr(item.photoIds);
    if (direct.length) return [...new Set(direct)];
    const photos = Array.isArray(item.photos) ? item.photos : [];
    const fromPhotos = photos
        .map((p) => s(obj(p)?.photoNumber))
        .filter((x): x is string => !!x);
    return [...new Set(fromPhotos)];
}

/* ── Identity ──────────────────────────────────────────────────────────── */

/** Slug segments mirror how the marketplace builds its own item links. */
function slugify(value: string): string {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
}

export function itemNumber(item: Record<string, unknown>): string | null {
    return s(item.itemNumber) ?? (item.itemNumber != null ? String(item.itemNumber) : null);
}

export function itemUrl(item: Record<string, unknown>): string {
    const num = itemNumber(item);
    if (!num) return 'https://www.thredup.com/';
    const department = (strArr(item.departmentTags)[0] ?? '').replace(/\s+/g, '-');
    const brand = s(item.brand) ?? '';
    const color = strArr(item.colorNames)[0] ?? '';
    const category = s(item.category) ?? '';
    // Repeated words are dropped so links stay readable when the marketplace
    // already embeds the brand inside the category label.
    const words = slugify([department, brand, color, category].filter(Boolean).join(' ')).split('-');
    const seen = new Set<string>();
    const deduped = words.filter((word) => (seen.has(word) ? false : (seen.add(word), true)));
    return `https://www.thredup.com/product/${deduped.join('-') || 'item'}/${num}`;
}

export function shopUrl(sellerId: string): string {
    return `https://www.thredup.com/shop/${encodeURIComponent(sellerId)}`;
}

/* ── Pricing ───────────────────────────────────────────────────────────── */

/**
 * `price`      — the live selling price shown to shoppers
 * `originalPrice` — the item's stated original (pre-discount) price
 * `msrp`       — retail / list price
 * `savings`    — fraction off retail, as published
 */
function pricePair(item: Record<string, unknown>) {
    const price = parseNumber(item.price);
    const originalPrice = parseNumber(item.originalPrice);
    const retail = parseNumber(item.msrp);
    const savings = parseNumber(item.savings);
    const discount = savings != null ? Math.round(savings * 100) : null;
    const savingsAmount = (retail != null && price != null) ? Math.round((retail - price) * 100) / 100 : null;
    return { price, originalPrice, retail, discount, savingsAmount };
}

/* ── Attributes ────────────────────────────────────────────────────────── */

function statusOf(item: Record<string, unknown>): ItemStatus {
    const state = s(item.state)?.toLowerCase();
    if (state === 'sold' || state === 'purchased') return 'sold';
    const availability = s(item.availability)?.toLowerCase();
    if (availability === 'instock' || state === 'listed') return 'available';
    if (availability && availability !== 'instock') return 'sold';
    return null;
}

function conditionLabel(item: Record<string, unknown>): string | null {
    const raw = s(item.qualityType) ?? s(item.qualityCode);
    if (!raw) return null;
    return raw
        .replace(/[_-]+/g, ' ')
        .split(' ')
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

function sellerInfo(item: Record<string, unknown>) {
    const seller = obj(item.thirdPartySeller);
    const shipping = obj(seller?.shippingProduct);
    const sellerId = seller?.id != null ? String(seller.id) : null;
    return {
        id: sellerId,
        type: s(seller?.sellerType),
        onVacation: bool(seller?.onVacation),
        coveredShipping: bool(seller?.coveredShipping),
        shippingCost: parseNumber(shipping?.shippingCost),
        isMarketplaceShop: sellerId !== null,
    };
}

function sellerShipping(item: Record<string, unknown>) {
    const seller = sellerInfo(item);
    const cost = seller.shippingCost;
    // Unknown stays null rather than asserting "not free" when the marketplace
    // publishes no shipping terms for the listing.
    const free = seller.coveredShipping === true
        ? true
        : cost === 0
          ? true
          : (seller.coveredShipping === false || cost !== null)
            ? false
            : null;
    return { shipping_cost: cost, free_shipping: free };
}

/* ── Shared core fields (portable across the thrift suite) ─────────────── */

function coreFields(item: Record<string, unknown>) {
    const { price, originalPrice, retail, savingsAmount } = pricePair(item);
    const colors = strArr(item.colorNames);
    const departments = strArr(item.departmentTags);
    const seller = sellerInfo(item);
    const photoIds = photoNumbers(item);
    const ship = sellerShipping(item);
    return {
        item_id: itemNumber(item),
        item_url: itemUrl(item),
        title: s(item.title),
        description: s(item.additionalDescription),
        main_image_url: photoIds.length ? imageUrl(photoIds[0]) : null,
        additional_image_urls: photoIds.slice(1).map(imageUrl),
        status: statusOf(item),
        current_price: price,
        original_price: originalPrice,
        currency: 'USD',
        discount_percentage: pricePair(item).discount,
        retail_price: retail,
        savings_amount: savingsAmount,
        on_sale: bool(item.sale),
        brand: s(item.brand),
        brand_id: item.brandId != null ? String(item.brandId) : null,
        size: s(item.sizeDisplay)?.replace(/^size\s+/i, '') ?? null,
        size_scale: s(obj(item.size)?.scale),
        condition: conditionLabel(item),
        quality_code: s(item.qualityCode),
        quality_type: s(item.qualityType),
        condition_description: s(item.conditionDescription),
        category: s(item.category),
        department: departments[0] ?? null,
        category_tags: strArr(item.categoryTags),
        department_tags: departments,
        color: colors[0] ?? null,
        colors,
        style_tags: strArr(item.styleTags),
        material: s(item.materials),
        likes_count: parseNumber(item.favoriteCount),
        is_sold: statusOf(item) === 'sold',
        availability: s(item.availability),
        supplier_id: item.supplierId != null ? String(item.supplierId) : null,
        warehouse_id: item.warehouseId != null ? String(item.warehouseId) : null,
        ships_from: s(item.shippingFrom),
        merchandising_department: s(item.merchandisingDepartment),
        gender: s(item.thredupGender),
        seller_username: null,
        seller_id: seller.id,
        seller_type: seller.type,
        seller_on_vacation: seller.onVacation,
        seller_covered_shipping: seller.coveredShipping,
        seller_shipping_cost: seller.shippingCost,
        shipping_cost: ship.shipping_cost,
        free_shipping: ship.free_shipping,
        is_nwt: bool(item.newWithTags),
        photo_count: photoIds.length,
        detailsFetched: false,
    };
}

/* ── Grading labels ────────────────────────────────────────────────────── */

/**
 * Labels grade a listing; they never decide whether it is exported. Every
 * discovered listing is written either way, so a labeled run and a plain run
 * yield the same number of rows.
 */
export interface SearchLabels {
    /** Identifiers grouped as the luxury tier. `undefined` = tag not requested. */
    luxuryIds?: Set<string>;
    /** Savings-off-retail floor to tag against. `undefined` = tag not requested. */
    minDiscountPercent?: number;
}

function applyLabels(record: ListingSearchRecord, labels?: SearchLabels): ListingSearchRecord {
    if (!labels) return record;
    if (labels.luxuryIds) {
        const luxury = record.item_id != null && labels.luxuryIds.has(String(record.item_id));
        record.is_luxury_brand = luxury;
        record.brand_tier = luxury ? 'luxe' : 'standard';
    }
    if (labels.minDiscountPercent != null) {
        record.meets_discount_target = record.discount_percentage != null
            && record.discount_percentage >= labels.minDiscountPercent;
    }
    return record;
}

/* ── Search ────────────────────────────────────────────────────────────── */

export function mapSearchItem(
    item: Record<string, unknown>,
    position: number,
    searchKeyword?: string,
    totalAvailable?: number,
    labels?: SearchLabels,
): ListingSearchRecord {
    return applyLabels({
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url: itemUrl(item),
        slug: slugify(s(item.title) ?? 'item'),
        ...coreFields(item),
        // Enrichment slots — filled in place when full details are requested
        size_detailed: null,
        fabric: null,
        care_instructions: null,
        features: [],
        pattern: null,
        measurements: null,
        measurements_display: null,
        mpn: null,
        mpn_title: null,
        item_specifics: null,
        // Grading slots — filled in place when a label is requested
        brand_tier: null,
        is_luxury_brand: null,
        meets_discount_target: null,
        position,
        search_keyword: searchKeyword ?? null,
        total_results_available: totalAvailable ?? null,
    }, labels);
}

/* ── Listing details ───────────────────────────────────────────────────── */

export function mapListingDetail(item: Record<string, unknown>, url?: string): ListingDetailsRecord {
    const measurements = obj(item.measurements);
    const measurementValues: Record<string, string | number | null> = {};
    if (measurements) {
        for (const [key, value] of Object.entries(measurements)) {
            if (key === 'display' || key === 'method') continue;
            if (value === null || value === undefined) continue;
            measurementValues[key] = typeof value === 'number' ? value : String(value);
        }
    }
    const materialTags = strArr(item.charsMaterial).map((tag) => s(tag)).filter((tag): tag is string => !!tag);
    const fabric = materialTags.length
        ? materialTags.join(', ')
        : (Array.isArray(item.materials)
            ? strArr(item.materials).map((m) => s(m)).filter((m): m is string => !!m).join(', ') || null
            : s(item.materials));
    const features = strArr(item.charsFeatures).map((f) => s(f)).filter((f): f is string => !!f);
    const care = Array.isArray(item.charsCareInstructions)
        ? strArr(item.charsCareInstructions).map((c) => s(c)).filter((c): c is string => !!c).join('; ') || null
        : s(item.charsCareInstructions);

    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url: url ?? itemUrl(item),
        slug: slugify(s(item.title) ?? 'item'),
        ...coreFields(item),
        size_detailed: s(item.sizeDisplayDetailed),
        fabric,
        care_instructions: care,
        features,
        pattern: s(item.charsPattern),
        measurements: Object.keys(measurementValues).length ? measurementValues : null,
        measurements_display: s(measurements?.display),
        mpn: s(item.mpn),
        mpn_title: s(item.mpnTitle),
        item_specifics: null,
        time_since_listed: null,
        is_newly_listed: null,
    };
}

/** Merge a full detail record into its search card — same row, no duplicates. */
export function enrichSearchRecord(base: ListingSearchRecord, detail: ListingDetailsRecord): ListingSearchRecord {
    return {
        ...base,
        title: detail.title ?? base.title,
        description: detail.description ?? base.description,
        main_image_url: detail.main_image_url ?? base.main_image_url,
        additional_image_urls: detail.additional_image_urls.length
            ? [detail.main_image_url, ...detail.additional_image_urls].filter((u): u is string => !!u)
            : base.additional_image_urls,
        status: detail.status ?? base.status,
        current_price: detail.current_price ?? base.current_price,
        original_price: detail.original_price ?? base.original_price,
        discount_percentage: detail.discount_percentage ?? base.discount_percentage,
        retail_price: detail.retail_price ?? base.retail_price,
        savings_amount: detail.savings_amount ?? base.savings_amount,
        on_sale: detail.on_sale ?? base.on_sale,
        brand: detail.brand ?? base.brand,
        brand_id: detail.brand_id ?? base.brand_id,
        size: detail.size ?? base.size,
        size_scale: detail.size_scale ?? base.size_scale,
        condition: detail.condition ?? base.condition,
        condition_description: detail.condition_description ?? base.condition_description,
        quality_code: detail.quality_code ?? base.quality_code,
        quality_type: detail.quality_type ?? base.quality_type,
        category: detail.category ?? base.category,
        department: detail.department ?? base.department,
        color: detail.color ?? base.color,
        colors: detail.colors.length ? detail.colors : base.colors,
        style_tags: detail.style_tags.length ? detail.style_tags : base.style_tags,
        material: detail.fabric ?? detail.material ?? base.material,
        likes_count: detail.likes_count ?? base.likes_count,
        availability: detail.availability ?? base.availability,
        seller_id: detail.seller_id ?? base.seller_id,
        seller_type: detail.seller_type ?? base.seller_type,
        seller_covered_shipping: detail.seller_covered_shipping ?? base.seller_covered_shipping,
        seller_shipping_cost: detail.seller_shipping_cost ?? base.seller_shipping_cost,
        shipping_cost: detail.shipping_cost ?? base.shipping_cost,
        free_shipping: detail.free_shipping ?? base.free_shipping,
        is_nwt: detail.is_nwt ?? base.is_nwt,
        photo_count: detail.photo_count || base.photo_count,
        // Detail-only intelligence lands on the same row, so comps and pricing
        // maths can use fabric, care, measurements and features without a join.
        size_detailed: detail.size_detailed ?? base.size_detailed,
        fabric: detail.fabric ?? base.fabric,
        care_instructions: detail.care_instructions ?? base.care_instructions,
        features: detail.features.length ? detail.features : base.features,
        pattern: detail.pattern ?? base.pattern,
        measurements: detail.measurements ?? base.measurements,
        measurements_display: detail.measurements_display ?? base.measurements_display,
        mpn: detail.mpn ?? base.mpn,
        mpn_title: detail.mpn_title ?? base.mpn_title,
        item_specifics: detail.item_specifics ?? base.item_specifics,
        detailsFetched: true,
    };
}

/* ── Seller shop inventory ─────────────────────────────────────────────── */

export function mapClosetItem(
    item: Record<string, unknown>,
    sellerShopId: string,
    position: number,
    shopTotal?: number,
): ClosetListingsRecord {
    return {
        featureType: 'closet_listings',
        scrapedAt: nowIso(),
        url: itemUrl(item),
        ...coreFields(item),
        seller_shop_id: sellerShopId,
        shop_total_listings: shopTotal ?? null,
        position,
    };
}

/* ── Sold history / comps ──────────────────────────────────────────────── */

export function mapSoldItem(
    item: Record<string, unknown>,
    sellerShopId: string,
    position: number,
    shopTotal?: number,
): SoldHistoryRecord {
    const price = parseNumber(item.price);
    const retail = parseNumber(item.msrp);
    const discountFromRetail = (retail != null && retail > 0 && price != null)
        ? Math.round((1 - price / retail) * 100)
        : null;
    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url: itemUrl(item),
        ...coreFields(item),
        seller_shop_id: sellerShopId,
        shop_total_sold: shopTotal ?? null,
        sold_price: price,
        discount_from_retail_percentage: discountFromRetail,
        position,
    };
}

/* ── Seller profile ────────────────────────────────────────────────────── */

export function mapSellerProfile(
    shop: Record<string, unknown>,
    sellerId: string,
    inventoryCount: number,
    soldCount: number,
): SellerProfileRecord {
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: shopUrl(sellerId),
        seller_id: sellerId,
        seller_type: s(shop.sellerType),
        shop_total_listings: inventoryCount,
        shop_total_sold: soldCount,
        average_rating: null,
        ratings_count: null,
        covered_shipping: null,
        on_vacation: null,
        is_marketplace_shop: s(shop.sellerType)?.toLowerCase().includes('p2p') ?? false,
    };
}

/* ── URL scrape ────────────────────────────────────────────────────────── */

export function mapUrlScrape(
    item: Record<string, unknown>,
    url: string,
    pageType: string,
    sellerShopId?: string,
): UrlScrapeRecord {
    const core = coreFields(item);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        item_id: core.item_id,
        item_url: core.item_url,
        title: core.title,
        description: core.description,
        main_image_url: core.main_image_url,
        additional_image_urls: core.additional_image_urls,
        status: core.status,
        current_price: core.current_price,
        original_price: core.original_price,
        retail_price: core.retail_price,
        discount_percentage: core.discount_percentage,
        brand: core.brand,
        size: core.size,
        condition: core.condition,
        likes_count: core.likes_count,
        seller_id: sellerShopId ?? core.seller_id,
        data: {},
    };
}

/** Re-surface an already-mapped catalog row through the URL feature. */
export function mapCoreForUrl(
    source: Record<string, unknown>,
    url: string,
    pageType: string,
): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        item_id: s(source.item_id),
        item_url: s(source.item_url),
        title: s(source.title),
        description: s(source.description),
        main_image_url: s(source.main_image_url),
        additional_image_urls: Array.isArray(source.additional_image_urls)
            ? (source.additional_image_urls as unknown[]).filter((u): u is string => typeof u === 'string')
            : [],
        status: (s(source.status) as ItemStatus) ?? null,
        current_price: parseNumber(source.current_price),
        original_price: parseNumber(source.original_price),
        retail_price: parseNumber(source.retail_price),
        discount_percentage: parseNumber(source.discount_percentage),
        brand: s(source.brand),
        size: s(source.size),
        condition: s(source.condition),
        likes_count: parseNumber(source.likes_count),
        seller_id: s(source.seller_id),
        data: {},
    };
}

/** Full detail row surfaced through the URL feature (keeps one row per item). */
export function mapUrlScrapeFromDetail(item: Record<string, unknown>, url: string): UrlScrapeRecord {
    const detail = mapListingDetail(item, url);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: detail.scrapedAt,
        url,
        pageType: 'listing',
        item_id: detail.item_id,
        item_url: detail.item_url,
        title: detail.title,
        description: detail.description,
        main_image_url: detail.main_image_url,
        additional_image_urls: detail.additional_image_urls,
        status: detail.status,
        current_price: detail.current_price,
        original_price: detail.original_price,
        retail_price: detail.retail_price,
        discount_percentage: detail.discount_percentage,
        brand: detail.brand,
        size: detail.size,
        condition: detail.condition,
        likes_count: detail.likes_count,
        seller_id: detail.seller_id,
        data: {},
    };
}

export { numArr };
