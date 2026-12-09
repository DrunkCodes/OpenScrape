import type {
    DesignerRef,
    FeatureType,
    GrailedRecord,
    Measurement,
} from '../types.js';
import { computeTimeSinceListed, isNewlyListed } from '../types.js';

// ─── Generic accessors ───────────────────────────────────────────────────────

function get(obj: Record<string, unknown> | null | undefined, path: string): unknown {
    if (!obj) return undefined;
    let current: unknown = obj;
    for (const part of path.split('.')) {
        if (current == null || typeof current !== 'object') return undefined;
        current = (current as Record<string, unknown>)[part];
    }
    return current;
}

function str(obj: Record<string, unknown> | null | undefined, path: string): string | null {
    const val = get(obj, path);
    return typeof val === 'string' && val.trim() ? val.trim() : null;
}

function num(obj: Record<string, unknown> | null | undefined, path: string): number | null {
    const val = get(obj, path);
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string') {
        const cleaned = val.replace(/[^0-9.\-]/g, '');
        const n = parseFloat(cleaned);
        if (Number.isFinite(n)) return n;
    }
    return null;
}

function bool(obj: Record<string, unknown> | null | undefined, path: string): boolean | null {
    const val = get(obj, path);
    if (typeof val === 'boolean') return val;
    if (val === 'true' || val === 1) return true;
    if (val === 'false' || val === 0) return false;
    return null;
}

function date(obj: Record<string, unknown> | null | undefined, path: string): string | null {
    const val = get(obj, path);
    if (typeof val === 'string' && val) {
        const d = new Date(val);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    if (typeof val === 'number') {
        const ts = val > 1e12 ? val : val * 1000;
        const d = new Date(ts);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    return null;
}

function nested(obj: Record<string, unknown>, key: string): Record<string, unknown> | null {
    const val = obj[key];
    return val && typeof val === 'object' && !Array.isArray(val)
        ? (val as Record<string, unknown>)
        : null;
}

function stringArray(obj: Record<string, unknown>, path: string): string[] | null {
    const val = get(obj, path);
    if (Array.isArray(val)) {
        const strs = val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
        return strs.length ? strs : null;
    }
    return null;
}

// ─── Derived helpers ─────────────────────────────────────────────────────────

function deriveStatus(raw: Record<string, unknown>): string {
    if (bool(raw, 'deleted') || bool(raw, 'is_deleted')) return 'deleted';
    if (bool(raw, 'sold') || bool(raw, 'is_sold')) return 'sold';
    if (bool(raw, 'reserved') || bool(raw, 'is_reserved')) return 'reserved';
    return 'active';
}

const CONDITION_MAP: Record<string, string> = {
    is_new_with_tags: 'New with Tags',
    is_new_without_tags: 'New without Tags',
    is_gently_used: 'Gently Used',
    is_used: 'Used',
    is_worn: 'Well Worn',
    new_with_tags: 'New with Tags',
    new_without_tags: 'New without Tags',
    gently_used: 'Gently Used',
    used: 'Used',
    well_worn: 'Well Worn',
    nwt: 'New with Tags',
};

function normalizeCondition(raw: string | null): string | null {
    if (!raw) return null;
    const lower = raw.trim().toLowerCase();
    return CONDITION_MAP[lower] ?? raw.trim();
}

function calcDiscount(original: number | null, current: number | null): number | null {
    if (original == null || current == null) return null;
    if (original <= 0 || current <= 0 || original <= current) return null;
    return Math.round(((original - current) / original) * 100);
}

function extractDesigners(raw: Record<string, unknown>): DesignerRef[] | null {
    const designers = raw.designers;
    if (!Array.isArray(designers)) return null;
    const mapped = designers
        .filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === 'object')
        .map((d) => ({
            id: Number(d.id ?? 0),
            name: String(d.name ?? ''),
        }))
        .filter((d) => d.name);
    return mapped.length ? mapped : null;
}

function extractImageUrls(raw: Record<string, unknown>): string[] | null {
    const urls: string[] = [];
    const cover = raw.cover_photo;
    if (cover && typeof cover === 'object') {
        const c = cover as Record<string, unknown>;
        const url = typeof c.image_url === 'string' ? c.image_url : typeof c.url === 'string' ? c.url : null;
        if (url) urls.push(url);
    }
    if (typeof raw.main_image_url === 'string' && raw.main_image_url) urls.push(raw.main_image_url);
    if (Array.isArray(raw.photos)) {
        for (const p of raw.photos) {
            if (typeof p === 'string') urls.push(p);
            else if (p && typeof p === 'object') {
                const f = p as Record<string, unknown>;
                const url = typeof f.image_url === 'string' ? f.image_url : typeof f.url === 'string' ? f.url : null;
                if (url) urls.push(url);
            }
        }
    }
    if (Array.isArray(raw.image_urls)) {
        for (const u of raw.image_urls) {
            if (typeof u === 'string') urls.push(u);
        }
    }
    return urls.length ? [...new Set(urls)] : null;
}

/**
 * Structured per-region shipping rates from the catalog record.
 * Returns both a friendly summary block and the US/domestic rate.
 */
function extractShipping(raw: Record<string, unknown>): {
    discounts: Record<string, unknown> | null;
    domesticCost: number | null;
    details: string | null;
} {
    const shipping = nested(raw, 'shipping');
    if (!shipping) return { discounts: null, domesticCost: null, details: null };

    const rates: Record<string, { amount: number | null; enabled: boolean }> = {};
    let domesticCost: number | null = null;
    for (const [region, cfg] of Object.entries(shipping)) {
        if (!cfg || typeof cfg !== 'object') continue;
        const rec = cfg as Record<string, unknown>;
        const amount = num(rec, 'amount');
        const enabled = rec.enabled === true;
        rates[region] = { amount, enabled };
        if (region === 'us' && enabled) domesticCost = amount;
    }

    const enabledRegions = Object.entries(rates)
        .filter(([, v]) => v.enabled && v.amount != null)
        .map(([region, v]) => `${region.toUpperCase()} $${v.amount}`);
    const freeUsa = rates.us?.enabled && rates.us?.amount === 0;

    const discounts: Record<string, unknown> = {
        usRate: rates.us?.amount ?? null,
        caRate: rates.ca?.amount ?? null,
        ukRate: rates.uk?.amount ?? null,
        euRate: rates.eu?.amount ?? null,
        asiaRate: rates.asia?.amount ?? null,
        auRate: rates.au?.amount ?? null,
        internationalRates: enabledRegions,
        freeDomesticShipping: freeUsa,
        shipsWorldwide: Object.values(rates).some((r) => r.enabled && r.amount != null && r.amount > 0),
    };

    const details = freeUsa
        ? 'Free domestic shipping'
        : domesticCost != null
          ? `$${domesticCost.toFixed(2)} domestic`
          : (enabledRegions[0] ?? null);

    return { discounts, domesticCost, details };
}

const MEASUREMENT_KEYS: Record<string, string> = {
    chest: 'Chest',
    length: 'Length',
    shoulder: 'Shoulder',
    sleeve: 'Sleeve',
    waist: 'Waist',
    inseam: 'Inseam',
};

function extractMeasurements(raw: Record<string, unknown>): Measurement[] | null {
    const measurements: Measurement[] = [];

    const rawMeasurements = raw.measurements ?? raw.measurement_objects;
    if (Array.isArray(rawMeasurements)) {
        for (const m of rawMeasurements) {
            if (!m || typeof m !== 'object') continue;
            const rec = m as Record<string, unknown>;
            const name = String(rec.name ?? rec.type ?? rec.label ?? '').trim();
            const value = String(rec.value ?? rec.size ?? rec.measurement ?? '').trim();
            if (!name) continue;
            const match = value.match(/([\d.]+)\s*(in|cm)?/i);
            measurements.push({
                name,
                value: value || 'N/A',
                unit: match?.[2]?.toLowerCase() ?? 'in',
                numeric_value: match ? parseFloat(match[1]) : undefined,
            });
        }
    }

    for (const [key, label] of Object.entries(MEASUREMENT_KEYS)) {
        if (measurements.some((m) => m.name.toLowerCase() === label.toLowerCase())) continue;
        const val = num(raw, `${key}_measurement`);
        if (val != null) {
            measurements.push({ name: label, value: `${val} in`, unit: 'in', numeric_value: val });
        }
    }
    return measurements.length ? measurements : null;
}

/** Traits (color, country of origin, era, …) as clean name/value pairs. */
function extractTraits(raw: Record<string, unknown>): Array<{ name: string; value: string }> | null {
    const traits = raw.traits;
    if (!Array.isArray(traits)) return null;
    const mapped: Array<{ name: string; value: string }> = [];
    for (const t of traits) {
        if (!t || typeof t !== 'object') continue;
        const rec = t as Record<string, unknown>;
        const name = String(rec.name ?? '').trim();
        const value = String(rec.value ?? '').trim();
        if (!name || !value) continue;
        mapped.push({ name, value });
    }
    return mapped.length ? mapped : null;
}

// ─── Main mapper ─────────────────────────────────────────────────────────────

/**
 * Map a raw catalog object to the full dataset record.
 * `source` documents the feature context (keyword, seller, URL) for the row.
 */
export function mapListingHit(
    raw: Record<string, unknown>,
    featureType: FeatureType,
    source: string,
): GrailedRecord {
    const itemId = str(raw, 'objectID') ?? str(raw, 'id') ?? str(raw, 'listing_id');
    const itemUrl = itemId ? `https://www.grailed.com/listings/${itemId}` : null;

    const user = nested(raw, 'user') ?? nested(raw, 'seller');
    const sellerScore = nested(user ?? {}, 'seller_score');

    const currentPrice = num(raw, 'price') ?? num(raw, 'price_i');
    const priceDrops = Array.isArray(raw.price_drops)
        ? (raw.price_drops.filter((v): v is number => typeof v === 'number' && v > 0) as number[])
        : Array.isArray(raw.priceDrops)
          ? (raw.priceDrops.filter((v): v is number => typeof v === 'number' && v > 0) as number[])
          : null;
    // Original price = highest known asking price (start of the drop trail)
    const originalPrice =
        priceDrops && priceDrops.length ? Math.max(...priceDrops) : num(raw, 'original_price');
    const shipping = extractShipping(raw);

    const designers = extractDesigners(raw);
    const createdAt = date(raw, 'created_at');
    const status = deriveStatus(raw);
    const soldPrice = num(raw, 'sold_price');

    return {
        featureType,
        scrapedAt: new Date().toISOString(),
        url: itemUrl,
        listingId: itemId,
        title: str(raw, 'title') ?? str(raw, 'name'),
        description: str(raw, 'description'),
        status,

        price: currentPrice,
        originalPrice,
        discountPercent: calcDiscount(originalPrice, currentPrice),
        priceDropped: bool(raw, 'dropped') ?? bool(raw, 'price_dropped'),
        priceDrops,
        currency: 'USD',
        shippingCost: shipping.domesticCost,
        shippingCostDetails: shipping.details,
        freeShipping: shipping.discounts?.freeDomesticShipping === true ? true : null,
        acceptsOffers: bool(raw, 'makeoffer') ?? bool(raw, 'make_an_offer_enabled'),
        sellerShippingDiscounts: shipping.discounts,

        brand: str(raw, 'designer_names') ?? designers?.map((d) => d.name).join(', ') ?? str(raw, 'brand'),
        designers,
        size: str(raw, 'size') ?? str(raw, 'size_name') ?? str(raw, 'pretty_size'),
        condition: normalizeCondition(str(raw, 'condition') ?? str(raw, 'condition_name')),
        category: str(raw, 'category'),
        subCategory:
            str(raw, 'subcategory')
            ?? str(raw, 'sub_category')
            ?? str(raw, 'category_path')?.split('.').slice(1).join('.')
            ?? str(raw, 'categoryPath')?.split('.').slice(1).join('.')
            ?? null,
        department: str(raw, 'department'),
        color: str(raw, 'color'),
        material: null,
        materialTags: null,
        styleTags: stringArray(raw, 'styles'),
        hashtags: null,
        tags: null,
        measurements: extractMeasurements(raw),
        measurementsText: null,
        itemSpecifics: extractTraits(raw),
        season: null,
        collection: null,
        authenticityStatus: null,
        marketTier: str(raw, 'strata') ?? str(raw, 'strata_name'),

        imageUrl: extractImageUrls(raw)?.[0] ?? null,
        imageUrls: extractImageUrls(raw),

        sellerUsername: str(user ?? {}, 'username') ?? str(raw, 'seller_username'),
        sellerId: num(user ?? {}, 'id') ?? num(raw, 'seller_id'),
        sellerLocation: str(raw, 'location'),
        sellerCountry: null,
        sellerRating: num(sellerScore ?? {}, 'rating_average') ?? num(user ?? {}, 'rating_average'),
        sellerReviewsCount: num(sellerScore ?? {}, 'rating_count') ?? num(user ?? {}, 'rating_count'),
        sellerItemsSold: num(user ?? {}, 'total_bought_and_sold'),
        sellerItemsListed: null,
        sellerResponseRate: null,
        sellerVerified: bool(user ?? {}, 'trusted_seller') ?? bool(user ?? {}, 'trusted'),

        likes: num(raw, 'likes_count') ?? num(raw, 'favorites_count') ?? num(raw, 'num_likes')
            ?? num(raw, 'followerCount') ?? num(raw, 'followerno'),
        comments: num(raw, 'comments_count') ?? num(raw, 'num_comments'),
        views: num(raw, 'views_count') ?? num(raw, 'num_views'),
        numberOfOffers: num(raw, 'number_of_offers'),
        heatScore: num(raw, 'heat_f') ?? num(raw, 'heat_score') ?? num(raw, 'popularity_score'),
        isPromoted: bool(raw, 'is_promoted') ?? bool(raw, 'promoted'),

        isSold: bool(raw, 'sold') ?? bool(raw, 'is_sold') ?? (status === 'sold'),
        soldPrice: soldPrice ?? null,
        soldShippingPrice: num(raw, 'sold_shipping_price'),
        postedAt: createdAt,
        lastUpdated: date(raw, 'price_updated_at') ?? date(raw, 'updated_at'),
        bumpedAt: date(raw, 'bumped_at') ?? date(raw, 'last_bumped_at'),
        soldAt: date(raw, 'sold_at'),
        timeSinceListed: computeTimeSinceListed(createdAt),
        isNewlyListed: isNewlyListed(createdAt),

        isVintage: null,
        isRare: null,
        isLimited: null,
        isCollab:
            raw.collaboration === true
            || bool(raw, 'is_collab')
            || bool(raw, 'collab')
            || null,

        shipsFrom: str(raw, 'location'),
        shipsTo: null,
        itemLocation: str(raw, 'location'),
        localPickupAvailable: null,
        internationalShipping: shipping.discounts?.shipsWorldwide === true ? true : null,
        quantity: 1,

        position: null,
        rank: null,
        keyword: source,
        pageType: null,
        detailsFetched: null,

        bio: null,
        displayName: null,
        sellerFeedback: null,
        data: null,
    };
}

// ─── Profile mapping ─────────────────────────────────────────────────────────

/**
 * Map a seller profile to a dataset row.
 * `feedback` carries recent love notes / feedback entries when available.
 */
export function mapSellerProfile(
    user: Record<string, unknown>,
    feedback: Array<Record<string, unknown>> | null,
): GrailedRecord {
    const username = str(user, 'username') ?? str(user, 'handle') ?? 'unknown';
    const notes = Array.isArray(feedback) && feedback.length ? feedback.slice(0, 10) : null;
    const score = nested(user, 'seller_score');

    return {
        ...emptyRecord('seller_profile', username),
        url: `https://www.grailed.com/${username}`,
        imageUrl: str(user, 'image_url') ?? str(user, 'avatar_url') ?? str(user, 'profile_url'),
        sellerUsername: username,
        sellerId: num(user, 'id'),
        sellerLocation: str(user, 'location') ?? str(user, 'city'),
        sellerCountry: str(user, 'country') ?? str(user, 'country_code'),
        sellerRating:
            num(user, 'rating_average') ?? num(score ?? {}, 'rating_average') ?? num(user, 'average_rating'),
        sellerReviewsCount:
            num(user, 'feedback_count')
            ?? num(score ?? {}, 'rating_count')
            ?? num(user, 'total_ratings'),
        sellerItemsSold:
            num(user, 'total_bought_and_sold') ??
            num(user, 'total_sold') ??
            num(user, 'sales_count') ??
            num(user, 'items_sold_count'),
        sellerItemsListed:
            num(user, 'items_listed_count') ?? num(user, 'items_listed') ?? num(user, 'active_listings_count'),
        sellerResponseRate: num(user, 'response_rate') ?? num(user, 'response_percentage'),
        sellerVerified:
            bool(user, 'trusted_seller') ??
            bool(user, 'trusted') ??
            bool(user, 'verified') ??
            bool(user, 'is_verified'),
        likes: num(user, 'likes_count') ?? num(user, 'total_likes'),
        postedAt: date(user, 'created_at') ?? date(user, 'join_date'),
        lastUpdated: date(user, 'last_active_at') ?? date(user, 'last_active'),
        pageType: 'seller',
        bio: str(user, 'about') ?? str(user, 'bio'),
        displayName: str(user, 'display_name') ?? str(user, 'name') ?? username,
        sellerFeedback: notes,
    };
}

// ─── Empty record skeleton ───────────────────────────────────────────────────

/** An all-null record skeleton for a feature, with context filled in. */
export function emptyRecord(featureType: FeatureType, source: string): GrailedRecord {
    return {
        featureType,
        scrapedAt: new Date().toISOString(),
        url: null,
        listingId: null,
        title: null,
        description: null,
        status: null,
        price: null,
        originalPrice: null,
        discountPercent: null,
        priceDropped: null,
        priceDrops: null,
        currency: 'USD',
        shippingCost: null,
        shippingCostDetails: null,
        freeShipping: null,
        acceptsOffers: null,
        sellerShippingDiscounts: null,
        brand: null,
        designers: null,
        size: null,
        condition: null,
        category: null,
        subCategory: null,
        department: null,
        color: null,
        material: null,
        materialTags: null,
        styleTags: null,
        hashtags: null,
        tags: null,
        measurements: null,
        measurementsText: null,
        itemSpecifics: null,
        season: null,
        collection: null,
        authenticityStatus: null,
        marketTier: null,
        imageUrl: null,
        imageUrls: null,
        sellerUsername: null,
        sellerId: null,
        sellerLocation: null,
        sellerCountry: null,
        sellerRating: null,
        sellerReviewsCount: null,
        sellerItemsSold: null,
        sellerItemsListed: null,
        sellerResponseRate: null,
        sellerVerified: null,
        likes: null,
        comments: null,
        views: null,
        numberOfOffers: null,
        heatScore: null,
        isPromoted: null,
        isSold: null,
        soldPrice: null,
        soldShippingPrice: null,
        postedAt: null,
        lastUpdated: null,
        bumpedAt: null,
        soldAt: null,
        timeSinceListed: null,
        isNewlyListed: null,
        isVintage: null,
        isRare: null,
        isLimited: null,
        isCollab: null,
        shipsFrom: null,
        shipsTo: null,
        itemLocation: null,
        localPickupAvailable: null,
        internationalShipping: null,
        quantity: null,
        position: null,
        rank: null,
        keyword: source,
        pageType: null,
        detailsFetched: null,
        bio: null,
        displayName: null,
        sellerFeedback: null,
        data: null,
    };
}
