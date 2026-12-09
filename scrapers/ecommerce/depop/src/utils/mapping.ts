import type {
    DepopCountryCode,
    ListingDetailsRecord,
    ListingSearchRecord,
    SellerProfileRecord,
    TrendingRecord,
} from '../types.js';
import { getMarketplace } from '../config/countries.js';
import type { DepopUser } from './depopClient.js';

export function nowIso(): string {
    return new Date().toISOString();
}

export function productUrl(slug: string | null | undefined): string {
    if (!slug) return 'https://www.depop.com/';
    return `https://www.depop.com/products/${slug}/`;
}

export function sellerUrl(username: string | null | undefined): string {
    if (!username) return 'https://www.depop.com/';
    return `https://www.depop.com/${username}/`;
}

export function parseNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const n = Number.parseFloat(String(value).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function titleFromDescription(description: unknown, slug?: string | null): string | null {
    const desc = typeof description === 'string' ? description.trim() : '';
    if (desc) {
        const firstLine = desc.split(/\n+/)[0]?.trim() ?? '';
        // Drop trailing hashtag clusters for a cleaner title (unicode-safe)
        const cleaned = firstLine
            .replace(/(?:\s*#[\p{L}\p{N}_’']+)+\s*$/gu, '')
            .replace(/\s*#[\p{L}\p{N}_’']+/gu, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (cleaned.length >= 3) return cleaned.slice(0, 180);
        if (firstLine) return firstLine.slice(0, 180);
    }
    if (slug) {
        const withoutUser = slug.replace(/^[a-z0-9_]+-/i, '').replace(/-[a-f0-9]{3,5}$/i, '');
        const titled = withoutUser.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
        return titled || slug.replace(/-/g, ' ');
    }
    return null;
}

export function extractImageUrls(product: Record<string, unknown>): string[] {
    const pictures = product.pictures_data;
    if (!Array.isArray(pictures)) return [];
    const urls: string[] = [];
    for (const pic of pictures) {
        if (!pic || typeof pic !== 'object') continue;
        const formats = (pic as { formats?: Record<string, { url?: string }> }).formats;
        if (!formats) continue;
        const preferred =
            formats.P0?.url ||
            formats.P8?.url ||
            formats.P1?.url ||
            formats.P7?.url ||
            formats.P6?.url ||
            formats.P5?.url ||
            formats.P4?.url ||
            formats.P2?.url;
        if (preferred) urls.push(preferred);
    }
    return urls;
}

export function extractHashtags(description: unknown): string[] {
    if (typeof description !== 'string') return [];
    const tags = description.match(/#[\w]+/g) ?? [];
    return [...new Set(tags.map((t) => t.toLowerCase()))];
}

export function extractSize(product: Record<string, unknown>): string | null {
    if (typeof product.size === 'string' && product.size.trim()) return product.size.trim();
    if (Array.isArray(product.sizes) && product.sizes.length) {
        return product.sizes
            .map((s) => {
                if (typeof s === 'string') return s;
                if (s && typeof s === 'object' && 'name' in s) return String((s as { name: unknown }).name);
                return null;
            })
            .filter(Boolean)
            .join(', ');
    }

    const variants = product.variants;
    if (variants && typeof variants === 'object') {
        const keys = Object.keys(variants as object);
        if (keys.length) return keys.join(', ');
    }
    return null;
}

function pricePair(product: Record<string, unknown>): {
    price: number | null;
    originalPrice: number | null;
    isOnSale: boolean | null;
    discountPercent: number | null;
    currency: string | null;
} {
    const currency =
        (typeof product.price_currency === 'string' && product.price_currency) ||
        null;

    const prices = product.prices as
        | {
              original_price?: { price?: string };
              current_price?: { price?: string };
              discounted_price?: { price?: string };
          }
        | undefined;

    const current = parseNumber(prices?.current_price?.price ?? product.price_amount);
    const original = parseNumber(prices?.original_price?.price ?? product.price_amount);
    const discounted = parseNumber(prices?.discounted_price?.price);

    let price = current;
    let originalPrice = original;
    let isOnSale: boolean | null = null;
    let discountPercent: number | null = null;

    if (discounted !== null && original !== null && discounted < original) {
        price = discounted;
        originalPrice = original;
        isOnSale = true;
        discountPercent = Math.round((1 - discounted / original) * 100);
    } else if (current !== null && original !== null && current < original) {
        isOnSale = true;
        discountPercent = Math.round((1 - current / original) * 100);
    } else if (current !== null && original !== null && current === original) {
        isOnSale = false;
        originalPrice = null;
    }

    return { price, originalPrice, isOnSale, discountPercent, currency };
}

function sellerUsernameFromProduct(product: Record<string, unknown>): string | null {
    const userData = product.user_data as { username?: string } | undefined;
    if (userData?.username) return userData.username;

    const seller = product.seller as { username?: string } | undefined;
    if (seller?.username) return seller.username;

    // Never guess the seller from a product slug — slug prefixes are not usernames.
    return null;
}

/** True when the listing is treated as sold / unavailable. */
export function isSoldProduct(product: Record<string, unknown>): boolean {
    const status = String(product.status ?? '').toUpperCase();
    const active = String(product.active_status ?? '').toLowerCase();
    const qty = parseNumber(product.quantity);

    if (status === 'M' || status === 'SOLD' || status === 'X' || status === 'MARKED_AS_SOLD') return true;
    if (active === 'sold' || active === 'inactive' || active === 'deleted') return true;
    if (qty === 0) return true;
    return false;
}

export function isAvailable(product: Record<string, unknown>): boolean | null {
    if (isSoldProduct(product)) return false;
    const active = product.active_status;
    if (typeof active === 'string') {
        if (active.toLowerCase() === 'active') return true;
        if (active.toLowerCase() === 'sold' || active.toLowerCase() === 'inactive') return false;
    }
    const status = String(product.status ?? '').toUpperCase();
    if (status === 'SOLD' || status === 'X' || status === 'M') return false;
    if (status === 'ONSALE' || status === 'P' || status === 'S') return true;
    return null;
}

export function mapSearchProduct(
    product: Record<string, unknown>,
    country: DepopCountryCode,
    position: number,
): ListingSearchRecord {
    const marketplace = getMarketplace(country);
    const slug = typeof product.slug === 'string' ? product.slug : null;
    const images = extractImageUrls(product);
    const pricing = pricePair(product);
    const likes = parseNumber(product.likes ?? product.likers_count);
    const sellerUsername = sellerUsernameFromProduct(product);

    return {
        featureType: 'listing_search',
        country,
        scrapedAt: nowIso(),
        url: productUrl(slug),
        listingId: product.id != null ? String(product.id) : slug,
        title: titleFromDescription(product.description, slug),
        shortDescription: typeof product.description === 'string' ? product.description.slice(0, 280) : null,
        fullDescription: null,
        price: pricing.price,
        originalPrice: pricing.originalPrice,
        currency: pricing.currency ?? marketplace.currency,
        isOnSale: pricing.isOnSale,
        discountPercent: pricing.discountPercent,
        brand: typeof product.brand === 'string' ? product.brand : null,
        size: extractSize(product),
        sizeType: null,
        condition: typeof product.condition === 'string' ? product.condition : null,
        conditionNotes: null,
        color: Array.isArray(product.colour) ? product.colour.join(', ') : null,
        material: null,
        pattern: null,
        measurements: null,
        category: typeof product.group === 'string' ? product.group : null,
        subCategory: null,
        tags: extractHashtags(product.description),
        imageUrl: images[0] ?? null,
        imageUrls: images,
        sellerUsername,
        sellerRating: null,
        likes,
        saves: null,
        views: null,
        comments: null,
        postedAt: typeof product.pub_date === 'string' ? product.pub_date : null,
        lastUpdated: null,
        shippingCost: parseNumber(product.national_shipping_cost),
        handlingTime: null,
        shipping: null,
        isAvailable: isAvailable(product),
        quantity: parseNumber(product.quantity),
        position,
        soldCount: null,
        detailsFetched: false,
    };
}

/** Merge a full product payload into a search row — one product, one dataset row. */
export function mergeSearchWithFullDetails(
    search: ListingSearchRecord,
    detailProduct: Record<string, unknown>,
    country: DepopCountryCode,
): ListingSearchRecord {
    const details = mapProductDetails(detailProduct, country);
    const images = details.imageUrls?.length ? details.imageUrls : (search.imageUrls ?? []);

    return {
        ...search,
        title: details.title ?? search.title,
        shortDescription: details.shortDescription ?? search.shortDescription,
        fullDescription: details.fullDescription,
        price: details.price ?? search.price,
        originalPrice: details.originalPrice ?? search.originalPrice,
        currency: details.currency ?? search.currency,
        isOnSale: details.isOnSale ?? search.isOnSale,
        discountPercent: details.discountPercent ?? search.discountPercent,
        brand: details.brand ?? search.brand,
        size: details.size ?? search.size,
        sizeType: details.sizeType ?? search.sizeType,
        condition: details.condition ?? search.condition,
        conditionNotes: details.conditionNotes ?? search.conditionNotes,
        color: details.color ?? search.color,
        material: details.material ?? search.material,
        pattern: details.pattern,
        measurements: details.measurements,
        category: details.category ?? search.category,
        subCategory: details.subCategory,
        tags: details.tags?.length ? details.tags : search.tags,
        imageUrl: images[0] ?? search.imageUrl,
        imageUrls: images,
        sellerUsername: details.sellerUsername ?? search.sellerUsername,
        sellerRating: details.sellerRating ?? search.sellerRating,
        likes: details.likes ?? search.likes,
        saves: details.saves ?? search.saves,
        views: details.views ?? search.views,
        comments: details.comments,
        postedAt: details.postedAt ?? search.postedAt,
        lastUpdated: details.lastUpdated,
        shippingCost: details.shipping?.cost ?? search.shippingCost,
        handlingTime: details.shipping?.handlingTime ?? search.handlingTime,
        shipping: details.shipping,
        isAvailable: details.isAvailable ?? search.isAvailable,
        quantity: details.quantity ?? search.quantity,
        soldCount: details.soldCount ?? search.soldCount,
        detailsFetched: true,
        scrapedAt: nowIso(),
    };
}

export function mapProductDetails(
    product: Record<string, unknown>,
    country: DepopCountryCode,
): ListingDetailsRecord {
    const marketplace = getMarketplace(country);
    const slug = typeof product.slug === 'string' ? product.slug : null;
    const images = extractImageUrls(product);
    const pricing = pricePair(product);
    const userData = product.user_data as { username?: string; badge?: string } | undefined;
    const sellerUsername = userData?.username ?? sellerUsernameFromProduct(product);
    const shippingCost = parseNumber(
        (product.prices as { current_price?: { price_break_down?: { shipping?: { amount?: string } } } } | undefined)
            ?.current_price?.price_break_down?.shipping?.amount ?? product.national_shipping_cost,
    );

    const measurements: Record<string, string> = {};
    if (typeof product.description === 'string') {
        const measBlock = product.description.match(/(?:measurements?|ptp|chest|length|waist|inseam)[:\s]+([\s\S]{0,400})/i);
        if (measBlock) {
            const lines = measBlock[0].split(/\n+/).map((l) => l.trim()).filter(Boolean);
            for (const line of lines) {
                const m = line.match(/^([A-Za-z\s.]+)[:\-]\s*(.+)$/);
                if (m) measurements[m[1].trim().toLowerCase()] = m[2].trim();
            }
        }
    }

    return {
        featureType: 'listing_details',
        country,
        scrapedAt: nowIso(),
        url: productUrl(slug),
        listingId: product.id != null ? String(product.id) : slug,
        title: titleFromDescription(product.description, slug),
        shortDescription: typeof product.description === 'string' ? product.description.slice(0, 280) : null,
        fullDescription: typeof product.description === 'string' ? product.description : null,
        price: pricing.price,
        originalPrice: pricing.originalPrice,
        currency: pricing.currency ?? marketplace.currency,
        isOnSale: pricing.isOnSale,
        discountPercent: pricing.discountPercent,
        brand: typeof product.brand === 'string' ? product.brand : null,
        size: extractSize(product),
        sizeType: null,
        condition: typeof product.condition === 'string' ? product.condition : null,
        conditionNotes: null,
        color: Array.isArray(product.colour) ? product.colour.join(', ') : null,
        material: null,
        pattern: null,
        measurements: Object.keys(measurements).length ? measurements : null,
        category: typeof product.group === 'string' ? product.group : null,
        subCategory: typeof product.product_type === 'string' ? product.product_type : null,
        tags: extractHashtags(product.description),
        imageUrls: images,
        sellerUsername,
        sellerRating: null,
        likes: parseNumber(product.likers_count ?? product.likes),
        saves: null,
        views: null,
        comments: parseNumber(product.comment_count),
        postedAt: typeof product.pub_date === 'string' ? product.pub_date : null,
        lastUpdated: typeof product.created_date === 'string' ? product.created_date : null,
        shipping: {
            cost: shippingCost,
            methods: Array.isArray(product.shipping_methods)
                ? product.shipping_methods
                      .map((m) => (m && typeof m === 'object' && 'shipping_id' in m ? String((m as { shipping_id: unknown }).shipping_id) : null))
                      .filter((x): x is string => Boolean(x))
                : null,
            shipsFrom: typeof product.address === 'string' ? product.address : null,
            shipsTo: null,
            estimatedDelivery: null,
            handlingTime: null,
            freeShippingOver: null,
            internationalShipping: product.hand_delivery === true ? true : null,
            returnPolicy: null,
        },
        isAvailable: isAvailable(product),
        quantity: parseNumber(product.quantity),
        soldCount: null,
        lastSold: null,
    };
}

function extractContact(bio: string | null | undefined): {
    email: string | null;
    phone: string | null;
    hasEmail: boolean;
    hasPhone: boolean;
    contactMethods: string[];
} {
    const text = bio ?? '';
    const emailMatch = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    const phoneMatch = text.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3}[\s.-]?\d{4}/);
    const email = emailMatch?.[0] ?? null;
    const phone = phoneMatch?.[0] ?? null;
    const contactMethods: string[] = [];
    if (email) contactMethods.push('email');
    if (phone) contactMethods.push('phone');
    if (/instagram|ig:|insta/i.test(text)) contactMethods.push('instagram');
    if (/whatsapp/i.test(text)) contactMethods.push('whatsapp');
    return {
        email,
        phone,
        hasEmail: Boolean(email),
        hasPhone: Boolean(phone),
        contactMethods,
    };
}

export function mapSellerProfile(
    user: DepopUser,
    country: DepopCountryCode,
    options: { extractContacts?: boolean; totalListings?: number | null } = {},
): SellerProfileRecord {
    const bio = typeof user.bio === 'string' ? user.bio : null;
    const contacts = options.extractContacts ? extractContact(bio) : {
        email: null,
        phone: null,
        hasEmail: null,
        hasPhone: null,
        contactMethods: null as string[] | null,
    };

    const picture = user.picture_data as { formats?: Record<string, { url?: string }> } | undefined;
    const avatar =
        picture?.formats?.U0?.url ||
        picture?.formats?.U1?.url ||
        picture?.formats?.U5?.url ||
        null;

    return {
        featureType: 'seller_profile',
        country,
        scrapedAt: nowIso(),
        url: sellerUrl(user.username),
        sellerUsername: user.username,
        displayName: [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.username,
        bio,
        joined: null,
        location: typeof user.country === 'string' ? user.country : null,
        followers: parseNumber(user.followers),
        following: parseNumber(user.following),
        totalLikes: null,
        totalSales: parseNumber(user.items_sold),
        totalListings: options.totalListings ?? null,
        soldCount: parseNumber(user.items_sold),
        averageSalePrice: null,
        rating: parseNumber(user.reviews_rating),
        reviewCount: parseNumber(user.reviews_total),
        responseRate: null,
        responseTime: null,
        isVerified: user.badge === 'verified' || user.verified === true,
        shopName: user.username ? `${user.username}'s shop` : null,
        website: typeof user.website === 'string' ? user.website : null,
        socialLinks: typeof user.website === 'string' ? { website: user.website } : null,
        hasEmail: contacts.hasEmail,
        email: contacts.email,
        hasPhone: contacts.hasPhone,
        phone: contacts.phone,
        contactMethods: contacts.contactMethods,
        fastResponder: null,
        data: {
            userId: user.id,
            avatar,
            language: user.language ?? null,
            badge: user.badge ?? null,
        },
    };
}

export function mapTrendingProduct(
    product: Record<string, unknown>,
    country: DepopCountryCode,
    rank: number,
): TrendingRecord {
    const slug = typeof product.slug === 'string' ? product.slug : null;
    const images = extractImageUrls(product);
    const pricing = pricePair(product);

    return {
        featureType: 'trending',
        country,
        scrapedAt: nowIso(),
        url: productUrl(slug),
        listingId: product.id != null ? String(product.id) : slug,
        title: titleFromDescription(product.description, slug),
        price: pricing.price,
        originalPrice: pricing.originalPrice,
        brand: typeof product.brand === 'string' ? product.brand : null,
        size: extractSize(product),
        condition: typeof product.condition === 'string' ? product.condition : null,
        rank,
        imageUrl: images[0] ?? null,
        imageUrls: images,
        category: typeof product.group === 'string' ? product.group : null,
        likes: parseNumber(product.likes ?? product.likers_count),
        sellerUsername: sellerUsernameFromProduct(product),
    };
}

/** Apply min/max price when provided. */
export function withinPriceRange(
    product: Record<string, unknown>,
    min?: number | null,
    max?: number | null,
): boolean {
    if (min == null && max == null) return true;
    const pricing = pricePair(product);
    if (pricing.price == null) return true;
    if (min != null && pricing.price < min) return false;
    if (max != null && pricing.price > max) return false;
    return true;
}

export function matchesCondition(product: Record<string, unknown>, condition?: string | null): boolean {
    if (!condition) return true;
    const c = String(product.condition ?? '').toLowerCase();
    const want = condition.toLowerCase().replace(/\s+/g, '_');
    return !c || c.includes(want) || want.includes(c);
}

export function matchesSize(product: Record<string, unknown>, size?: string | null): boolean {
    if (!size) return true;
    const got = (extractSize(product) ?? '').toLowerCase();
    const want = size.toLowerCase();
    return !got || got.includes(want) || want.includes(got);
}
