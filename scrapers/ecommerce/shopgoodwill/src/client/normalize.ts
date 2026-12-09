/**
 * Normalize raw marketplace rows into clean, thrift-resale-focused records.
 * Brand, size, color, material, and style-tag extraction tuned for
 * vintage, workwear, streetwear, and outdoor gear.
 */

import type { FeatureType, ListingType, ListingSearchRecord } from '../types.js';
import type { SearchItemRaw } from './api/search.js';
import type { ItemDetailRaw } from './api/items.js';

// ─── Listing type mapping ───────────────────────────────────────

/**
 * Raw listingType values:
 *   0 = Auction only
 *   1 = Buy It Now only
 *   2 = Auction + Buy It Now (or Stock)
 */
const LISTING_TYPE_MAP: Record<number, ListingType> = {
    0: 'auction',
    1: 'buy_it_now',
    2: 'auction_bin',
};

// ─── Thrift brand extraction ────────────────────────────────────

/** Common thrift-hunt brand names, ordered longest-first to avoid partial matches. */
const KNOWN_BRANDS = [
    'Stone Island', 'The North Face', 'Ralph Lauren', 'Tommy Hilfiger', 'New Balance',
    'Carhartt', 'Patagonia', 'Arc\'teryx', 'Levi\'s', 'Levis', 'Columbia', 'Champion',
    'Lululemon', 'Wrangler', 'Dickies', 'Nike', 'Adidas', 'Puma', 'Reebok', 'Jordan',
    'Yeezy', 'Converse', 'Vans', 'Asics', 'Brooks', 'Kappa', 'Fila', 'Hanes',
    'Polo', 'Stussy', 'Supreme', 'Palace', 'Kith', 'Carsicko', 'Trapstar',
    'Lands\'End', 'Lands End', 'Timberland', 'Dr. Martens', 'Doc Martens',
    'Coach', 'Michael Kors', 'Kate Spade', 'Dooney', 'Louis Vuitton', 'Guess',
    'Gucci', 'Prada', 'Chanel', 'Tiffany', 'Burberry', 'DKNY', 'Calvin Klein',
    'Mountain Hardwear', 'Salomon', 'Marmot', 'REI', 'Eddie Bauer', 'Woolrich',
    'Pendleton', 'Carolina', 'Red Wing', 'Thorogood', 'Birkenstock', 'Doc',
    'Izod', 'Nautica', 'Gant', 'J.Crew', 'J Crew', 'Abercrombie', 'Hollister',
    'Levi', 'Lee', 'Urban Outfitters', 'Free People', 'Zara', 'Uniqlo',
];

function extractBrand(title: string): string | null {
    if (!title) return null;
    for (const brand of KNOWN_BRANDS) {
        const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\b${escaped}\\b`, 'i');
        if (regex.test(title)) return brand;
    }
    return null;
}

// ─── Style tag detection (vintage / streetwear / gorpcore) ─────

const STYLE_TAG_PATTERNS: Array<[string, RegExp]> = [
    ['vintage', /\b(vintage|vtg|90s|80s|70s|retro)\b/i],
    ['y2k', /\b(y2k|2000s)\b/i],
    ['gorpcore', /\b(gorp|gorpcore|outdoor|technical|trail)\b/i],
    ['workwear', /\b(workwear|work wear|carpenter|dungaree|chore|blanket-lined|artic)\b/i],
    ['streetwear', /\b(streetwear|skate|skater|hip ?hop)\b/i],
    ['single-stitch', /\b(single[- ]?stitch|made in usa|usa[- ]?made)\b/i],
    ['denim', /\b(denim|jean|501|505|517|550|569)\b/i],
    ['flannel', /\b(flannel|plaid)\b/i],
    ['military', /\b(military|army|navy surplus|m-65|m65|bdu|fatigue)\b/i],
    ['varsity', /\b(varsity|letterman)\b/i],
    ['designer', /\b(louis vuitton|gucci|prada|chanel|coach|burberry)\b/i],
];

function extractStyleTags(title: string, description: string | null): string[] {
    const text = `${title ?? ''} ${description ?? ''}`;
    const tags: string[] = [];
    for (const [tag, pattern] of STYLE_TAG_PATTERNS) {
        if (pattern.test(text)) tags.push(tag);
    }
    return tags;
}

// ─── Lot detection ──────────────────────────────────────────────

const LOT_PATTERNS = /\b(lot|bundle|set|pack|pair|kit|collection|assortment|group)\b/i;

function detectLot(title: string, quantity: number | null): boolean {
    if (quantity != null && quantity > 1) return true;
    return LOT_PATTERNS.test(title ?? '');
}

// ─── Category path parsing ─────────────────────────────────────

function parseCategoryPath(catFullName: string | null | undefined): {
    category: string | null;
    subCategory: string | null;
    categoryPath: string | null;
} {
    if (!catFullName) return { category: null, subCategory: null, categoryPath: null };
    const parts = catFullName.split('>').map((s) => s.trim()).filter(Boolean);
    return {
        category: parts[0] ?? null,
        subCategory: parts.length > 1 ? parts[parts.length - 1] : null,
        categoryPath: catFullName,
    };
}

// ─── Timing / engagement signals ────────────────────────────────

function detectEndingSoon(remainingTime: string | null, endTime: string | null): boolean {
    if (remainingTime) {
        const hours = remainingTime.match(/(\d+)\s*h/);
        const mins = remainingTime.match(/(\d+)\s*m/);
        const totalMins = (hours ? parseInt(hours[1], 10) * 60 : 0) + (mins ? parseInt(mins[1], 10) : 0);
        return totalMins > 0 && totalMins <= 60;
    }
    if (endTime) {
        const end = new Date(endTime);
        const diffMs = end.getTime() - Date.now();
        return diffMs > 0 && diffMs <= 3_600_000;
    }
    return false;
}

function detectNewlyListed(startTime: string | null): boolean {
    if (!startTime) return false;
    const start = new Date(startTime).getTime();
    if (Number.isNaN(start)) return false;
    const diffMs = Date.now() - start;
    return diffMs >= 0 && diffMs <= 86_400_000;
}

// ─── Size / color / material extraction ────────────────────────

function extractSize(title: string, raw: Record<string, unknown>): string | null {
    if (!title) return null;
    const sizeMatch = title.match(/\b(?:Size|Sz|US)\s*[:.]?\s*([A-Z0-9.]+(?:\s*[A-Z0-9.]+)?)/i);
    if (sizeMatch) return sizeMatch[1].trim();
    // Waist x inseam (jeans)
    const jeansMatch = title.match(/\b(\d{2})\s*[xX×]\s*(\d{2})\b/);
    if (jeansMatch) return `${jeansMatch[1]}x${jeansMatch[2]}`;
    const generic = title.match(/\b(XS|S|M|L|XL|XXL|2XL|3XL|XXXL)\b/);
    if (generic) return generic[1];
    const shoe = title.match(/\b(\d{1,2}(?:\.\d)?)\b/);
    if (shoe && /shoe|sneaker|boot|jordan|nike|adidas|dunk|af1/i.test(title)) {
        return shoe[1];
    }
    void raw;
    return null;
}

function extractColor(title: string): string | null {
    if (!title) return null;
    const m = title.match(
        /\b(Black|White|Red|Blue|Green|Yellow|Pink|Purple|Orange|Brown|Gray|Grey|Silver|Gold|Navy|Teal|Maroon|Olive|Camouflage|Camo|Tan|Beige|Ivory|Cream|Coral|Turquoise|Magenta|Lavender|Charcoal|Rust|Burgundy|Khaki|Platinum|Bronze)\b/i,
    );
    return m ? m[1] : null;
}

function extractMaterial(title: string): string | null {
    if (!title) return null;
    const m = title.match(
        /\b(Leather|Suede|Canvas|Denim|Cotton|Silk|Wool|Cashmere|Linen|Polyester|Nylon|Corduroy|Fleece|Rubber|Stainless Steel|Sterling Silver|Titanium|Brass|Copper|Crystal|Pearl|Down|Gore-?Tex)\b/i,
    );
    return m ? m[1] : null;
}

// ─── Goodwill region mapping ────────────────────────────────────

const KNOWN_REGIONS: Record<number, string> = {
    2: 'Goodwill of Orange County',
    8: 'Goodwill of Silicon Valley',
    17: 'Goodwill of Central Arizona',
    32: 'Goodwill of North Georgia',
    34: 'Goodwill of Middle Tennessee',
    38: 'Heart of Florida Goodwill',
    50: 'Goodwill of Southeastern Wisconsin',
    53: 'Vermont Goodwill',
    59: 'Goodwill of Kansas',
    60: 'Goodwill of Central Iowa',
    77: 'Goodwill of Central & Southern Indiana',
    83: 'Goodwill of South Florida',
    95: 'Goodwill of Denver',
    98: 'Goodwill of Southern Nevada',
    106: 'Goodwill of Delaware Valley',
    115: 'Goodwill of Greater Milwaukee',
    125: 'Goodwill of San Francisco',
    130: 'Goodwill of Northern New England',
    143: 'Goodwill of the Olympics & Rainier Region',
    171: 'Goodwill of Hawaii',
    175: 'Goodwill of the Southern Piedmont',
    216: 'Goodwill of Southeastern Michigan',
    251: 'Goodwill of Greater Philadelphia',
    317: 'Goodwill of Western New York',
    333: 'Goodwill Industries of Northeast Florida',
    356: 'Goodwill of Upstate NY',
    363: 'Goodwill of Greater Houston',
    372: 'Goodwill Industries of Michiana',
    382: 'Suncoast Goodwill',
    391: 'Goodwill of Northwest NC',
    418: 'Goodwill of Middle TN',
    500: 'Goodwill of Alaska',
};

function resolveRegion(sellerId: number | null): string | null {
    if (sellerId == null) return null;
    return KNOWN_REGIONS[sellerId] ?? `Goodwill Region #${sellerId}`;
}

// ─── Image helpers ──────────────────────────────────────────────

function normalizeImageUrl(url: string | null): string | null {
    if (!url) return null;
    return url.replace(/\\/g, '/');
}

function extractAdditionalImages(raw: Record<string, unknown>): string[] {
    const images: string[] = [];
    const gallery = raw.galleryURL;
    if (typeof gallery === 'string' && gallery) {
        images.push(normalizeImageUrl(gallery)!);
    }
    return images.filter(Boolean);
}

function computeDiscount(currentPrice: number | null, estimatedRetail: number | null): number | null {
    if (currentPrice == null || estimatedRetail == null || estimatedRetail <= 0) return null;
    if (currentPrice > estimatedRetail) return 0;
    return Math.round((1 - currentPrice / estimatedRetail) * 100);
}

// ─── Main normalizer ────────────────────────────────────────────

/** A fully normalized product row for any listing-like feature. */
export type NormalizedProduct<F extends FeatureType = FeatureType> = Omit<
    ListingSearchRecord,
    'featureType'
> & { featureType: F };

/** Structural supertype shared by all product-style rows. */
export type AnyProductRecord = NormalizedProduct;

/** Normalize a raw search/browse row into a full product record. */
export function normalizeSearchItem<F extends FeatureType>(
    raw: SearchItemRaw,
    featureType: F,
    position: number,
    detailsFetched = false,
): NormalizedProduct<F> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = raw as any;

    const title: string = r.title ?? '';
    const catInfo = parseCategoryPath(r.catFullName);
    const listingTypeRaw: number | null = r.listingType ?? null;
    const listingType: ListingType =
        LISTING_TYPE_MAP[listingTypeRaw ?? -1] ?? (r.isStock === true ? 'stock' : 'unknown');
    const remainingTime: string | null = r.remainingTime?.trim() ?? null;
    const startTime: string | null = r.startTime ?? null;
    const endTime: string | null = r.endTime ?? null;
    const numBids: number | null = r.numBids ?? null;
    const views: number | null = r.views ?? null;
    const shippingPrice: number | null = r.shippingPrice ?? null;
    const quantity: number | null = r.itemQuantity ?? null;

    const currentBid: number | null = r.currentPrice ?? null;
    const buyItNowPrice: number | null = r.buyNowPrice || null;
    const startingBid: number | null = r.startingPrice ?? r.minimumBid ?? null;

    const description: string | null =
        typeof r.shortDescription === 'string' && r.shortDescription.trim()
            ? r.shortDescription
            : typeof r.description === 'string' && r.description.trim()
              ? stripHtml(r.description)
              : null;
    const freeShipping = shippingPrice === 0 || shippingPrice === null;

    return {
        featureType,
        scrapedAt: new Date().toISOString(),

        listingId: r.itemId != null ? String(r.itemId) : null,
        url: r.itemId != null ? `https://shopgoodwill.com/item/${r.itemId}` : '',
        title: title || null,
        shortDescription: description,
        fullDescription: null,

        price: currentBid,
        originalPrice: r.estimatedRetailPrice ?? null,
        currency: 'USD',
        isOnSale: computeDiscount(currentBid, r.estimatedRetailPrice) != null ? true : null,
        discountPercent: computeDiscount(currentBid, r.estimatedRetailPrice),

        brand: extractBrand(title),
        size: extractSize(title, r),
        condition: r.condition ?? null,
        color: extractColor(title),
        material: extractMaterial(title),
        styleTags: extractStyleTags(title, description),

        category: catInfo.category,
        subCategory: catInfo.subCategory,
        categoryPath: catInfo.categoryPath,
        itemSpecifics: null,

        imageUrl: normalizeImageUrl(r.imageURL ?? r.imageUrl ?? null),
        imageUrls: extractAdditionalImages(r),

        sellerName: r.sellerName ?? r.sellerCompanyName ?? resolveRegion(r.sellerId ?? null),
        sellerId: r.sellerId != null ? String(r.sellerId) : null,
        sellerRating: r.sellerRating ?? null,
        sellerLocation: r.sellerLocation ?? null,
        sellerItemsCount: r.sellerItemsCount ?? null,

        likes: r.watchersCount ?? r.watchCount ?? null,
        views,
        bidCount: numBids,
        currentBid,
        startingBid,
        buyItNowPrice,
        listingType,

        isEndingSoon: detectEndingSoon(remainingTime, endTime),
        isNewlyListed: detectNewlyListed(startTime),
        startTime,
        endTime,
        soldAt: r.soldAt ?? null,
        isSold: null,

        shippingCost: shippingPrice,
        freeShipping,
        shippingDiscounts: null,
        itemLocation: r.itemLocation ?? null,
        goodwillRegion: r.goodwillRegion ?? resolveRegion(r.sellerId ?? null),

        quantity,
        isLot: detectLot(title, quantity),
        isFeatured: r.itemfeatured === true || r.featured === true,

        position,
        detailsFetched,
    };
}

/** Merge full-detail fields into an existing record — same row, enriched in place. */
export function enrichWithDetail<T extends AnyProductRecord>(
    record: T,
    detail: ItemDetailRaw,
): T {
    // ── Gallery: imageServer + `;`-separated paths ──
    const gallery: string[] = [];
    if (detail.imageServer && detail.imageUrlString) {
        for (const part of detail.imageUrlString.split(';')) {
            const path = part.trim().replace(/\\/g, '/');
            if (path) gallery.push(`${detail.imageServer.replace(/\/$/, '')}/${path}`);
        }
    }

    // ── Structured lines parsed out of the description ──
    const cleanedDescription = stripHtml(detail.description ?? '');
    const parsedSpecifics = parseDetailSpecifics(cleanedDescription);
    const itemSpecifics: Record<string, string> = {
        ...parsedSpecifics,
        ...(gallery.length ? {} : {}),
    };
    if (!itemSpecifics.Size && detail.categoryParentList) {
        const last = detail.categoryParentList.split('|').pop()?.trim();
        if (last && /^size/i.test(last)) itemSpecifics.Size = last.replace(/^size\s*/i, '');
    }

    // ── Shipping / pickup signals ──
    const shippingDiscounts: Record<string, unknown> = {
        combinedShippingAllowed: detail.noCombineShipping !== true,
        pickupAvailable: detail.pickupOnly === true || detail.storePickupOnly === true,
    };
    if (detail.shippingPrice != null) shippingDiscounts.shippingCost = detail.shippingPrice;
    if (detail.pickupCity) shippingDiscounts.pickupCity = detail.pickupCity;
    if (detail.pickupState) shippingDiscounts.pickupState = detail.pickupState;

    const sellerName =
        detail.sellerCompanyName ?? detail.sellerLandingPageName ?? record.sellerName;
    const itemLocation = detail.pickupCity
        ? [detail.pickupCity, detail.pickupState].filter(Boolean).join(', ')
        : record.itemLocation;

    const styleTags = extractStyleTags(
        `${record.title ?? ''} ${detail.keyWords ?? ''}`,
        cleanedDescription,
    );

    return {
        ...record,
        detailsFetched: true,
        shortDescription: cleanedDescription || record.shortDescription,
        fullDescription: cleanedDescription || null,
        condition: parsedSpecifics.Condition ?? record.condition,
        brand: parsedSpecifics.Brand ?? record.brand,
        size: parsedSpecifics.Size ?? record.size,
        price: detail.currentPrice ?? record.price,
        currentBid: detail.currentPrice ?? record.currentBid,
        buyItNowPrice: detail.buyNowPrice || record.buyItNowPrice,
        bidCount: detail.numberOfBids ?? record.bidCount,
        listingType:
            LISTING_TYPE_MAP[detail.listingType ?? -1] ??
            (detail.isStock === true ? 'stock' : record.listingType),
        startTime: detail.startTime ?? record.startTime,
        endTime: detail.endTime ?? record.endTime,
        shippingCost: detail.shippingPrice ?? record.shippingCost,
        freeShipping: detail.shippingPrice === 0 || record.freeShipping,
        itemLocation,
        sellerName,
        sellerLocation: detail.sellerLandingPageName ?? record.sellerLocation,
        goodwillRegion: sellerName ?? record.goodwillRegion,
        imageUrl: gallery[0] ?? record.imageUrl,
        imageUrls: gallery.length ? gallery : record.imageUrls,
        itemSpecifics: Object.keys(itemSpecifics).length ? itemSpecifics : record.itemSpecifics,
        shippingDiscounts,
        styleTags,
    };
}

/** Strip HTML tags and collapse whitespace. */
function stripHtml(html: string): string {
    return html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Pull "Label: value" pairs from the cleaned description text. */
function parseDetailSpecifics(text: string): Record<string, string> {
    const specifics: Record<string, string> = {};
    const patterns = ['Title', 'Condition', 'Brand', 'Size', 'Color', 'Material', 'Measurements'];
    for (const label of patterns) {
        const match = text.match(
            new RegExp(`${label}\\s*:\\s*([^:]{1,160}?)(?=\\s+[A-Z][A-Za-z]{1,15}\\s*:|$)`, 'i'),
        );
        if (match?.[1]) {
            const value = match[1].trim().replace(/\s+/g, ' ');
            if (value) specifics[label] = value;
        }
    }
    return specifics;
}

/** Region name resolver reused by the seller-profile feature. */
export { resolveRegion };
