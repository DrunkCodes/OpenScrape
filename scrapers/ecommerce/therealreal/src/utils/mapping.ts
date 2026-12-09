import type {
    ListingSearchRecord, ListingDetailsRecord, ClosetListingsRecord,
    SellerProfileRecord, SoldHistoryRecord, UrlScrapeRecord, ItemStatus,
} from '../types.js';
import type { DesignerEntry } from './theRealRealClient.js';

export function nowIso(): string { return new Date().toISOString(); }

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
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

export type DesignerNameResolver = (id: string | null | undefined) => string | null;

/** "<ul><li>x</li></ul>" → "x" — detail descriptions arrive as small HTML fragments. */
export function stripHtml(html: string | null): string | null {
    if (!html) return null;
    const text = html
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
    const collapsed = text
        .replace(/[ \t]+/g, ' ')
        .replace(/\s*\n\s*/g, '\n')
        .replace(/\n{2,}/g, '\n')
        .trim();
    return collapsed || null;
}
interface PriceInfo {
    current: number | null;
    original: number | null;
    msrp: number | null;
    currency: string | null;
    discountPct: number | null;
    dropAmount: number | null;
}

/** List price vs. discounted price vs. estimated retail (msrp). */
export function priceInfo(p: Record<string, unknown>): PriceInfo {
    const price = obj(p.price);
    const discount = obj(p.discount);
    const listValue = parseNumber(price?.value);
    const discValue = parseNumber(obj(discount?.price)?.value);
    const hasDiscount =
        discount != null && discValue != null && listValue != null && discValue < listValue;

    const calc = obj(discount?.calculation);
    let pct = calc?.type === 'percent' ? parseNumber(calc.value) : null;
    if (pct == null && hasDiscount && listValue != null && discValue != null) {
        pct = Math.round(((listValue - discValue) / listValue) * 1000) / 10;
    }

    const msrpRaw = p.msrp;
    const msrp = msrpRaw && typeof msrpRaw === 'object'
        ? parseNumber((msrpRaw as Record<string, unknown>).value)
        : parseNumber(msrpRaw);

    const drop =
        hasDiscount && listValue != null && discValue != null
            ? Math.round((listValue - discValue) * 100) / 100
            : null;

    return {
        current: hasDiscount ? discValue : listValue,
        original: hasDiscount ? listValue : null,
        msrp,
        currency: s(price?.currency) ?? 'USD',
        discountPct: pct,
        dropAmount: drop,
    };
}

/** Full image gallery — prefers the enlarged variant of each photo. */
export function imageUrls(p: Record<string, unknown>): { main: string | null; all: string[] } {
    const urls: string[] = [];
    for (const img of arr(p.images)) {
        const group = obj(img);
        if (!group) continue;
        const media = arr(group.media);
        let src: string | null = null;
        for (const m of media) {
            const mm = obj(m);
            if (mm?.size === 'large' && typeof mm.src === 'string') { src = mm.src; break; }
        }
        if (!src) {
            for (const m of media) {
                const mm = obj(m);
                if (typeof mm?.src === 'string') { src = mm.src; break; }
            }
        }
        if (src && !urls.includes(src)) urls.push(src);
    }
    return { main: urls[0] ?? null, all: urls };
}

/** Product URL → department / category / subcategory slugs. */
export function pathParts(href: string | null): {
    department: string | null;
    category: string | null;
    subcategory: string | null;
} {
    const empty = { department: null, category: null, subcategory: null };
    if (!href) return empty;
    try {
        const u = new URL(href);
        const idx = u.pathname.indexOf('/products/');
        if (idx < 0) return empty;
        const segs = u.pathname
            .slice(idx + '/products/'.length)
            .split('/')
            .filter(Boolean);
        return {
            department: segs[0] ?? null,
            category: segs[1] ?? null,
            subcategory: segs[2] ?? null,
        };
    } catch {
        return empty;
    }
}

export function statusOf(p: Record<string, unknown>): ItemStatus {
    const type = String(obj(p.availability)?.type ?? '').toLowerCase();
    if (type === 'available') return 'available';
    if (type === 'sold') return 'sold';
    if (type === 'hold' || type === 'on hold') return 'reserved';
    if (type) return 'not_for_sale';
    return null;
}

function sizeOf(p: Record<string, unknown>): string | null {
    const vals: string[] = [];
    for (const sz of arr(p.sizes)) {
        const v = s(obj(sz)?.value);
        if (v && !vals.includes(v)) vals.push(v);
    }
    return vals.length ? vals.join(' / ') : null;
}

function colorNames(p: Record<string, unknown>): string[] {
    const out: string[] = [];
    for (const c of arr(p.colors)) {
        const n = s(obj(c)?.name);
        if (n) out.push(n);
    }
    return out;
}

function specifics(p: Record<string, unknown>): Record<string, string> | null {
    const out: Record<string, string> = {};
    for (const n of arr(p.notes)) {
        const g = obj(n);
        const label = s(g?.label);
        const content = s(g?.content);
        if (label && content) out[label] = content;
    }
    return Object.keys(out).length ? out : null;
}

function isVintageLabel(title: string | null, slug: string | null): boolean | null {
    const hay = `${title ?? ''} ${slug ?? ''}`.toLowerCase();
    return hay.includes('vintage') ? true : null;
}

/* ── Mappers ──────────────────────────────────────────────────────────── */

export function mapSearchCard(
    p: Record<string, unknown>,
    position: number,
    resolveDesigner: DesignerNameResolver,
): ListingSearchRecord {
    const href = s(p.href);
    const links = obj(p.links);
    const price = priceInfo(p);
    const { main, all } = imageUrls(p);
    const path = pathParts(href);
    const status = statusOf(p);
    const title = s(p.name);
    const slug = s(p.slug);
    const colors = colorNames(p);

    return {
        featureType: 'listing_search',
        scrapedAt: nowIso(),
        url: href ?? 'https://www.therealreal.com/',
        item_id: s(p.id),
        sku: s(p.sku),
        item_url: href ?? '',
        title,
        description: null,
        main_image_url: main,
        additional_image_urls: all.slice(1),
        status,
        slug,

        current_price: price.current,
        original_price: price.original,
        msrp_price: price.msrp,
        currency: price.currency,
        discount_percentage: price.discountPct,
        price_drop_amount: price.dropAmount,
        shipping_cost: null,
        shipping_discount: null,
        free_shipping: null,
        accepts_offers: null,

        brand: resolveDesigner(s(links?.designer)),
        size: sizeOf(p),
        condition: s(p.condition),
        category: path.category,
        department: path.department,
        subcategory: path.subcategory,
        color: colors[0] ?? null,
        style_tags: colors.slice(1),
        pattern: null,
        material: null,

        created_at: null,
        updated_at: null,
        scraped_at: nowIso(),

        likes_count: null,
        shares_count: null,
        comments_count: null,
        is_sold: status === 'sold',
        number_of_offers: null,

        seller_username: null,
        seller_id: null,
        seller_display_name: null,
        seller_avatar_url: null,
        seller_rating: null,
        seller_love_notes_count: null,
        seller_items_sold: null,
        seller_closet_size: null,
        seller_location: null,
        seller_verified: null,
        seller_last_active: null,

        is_nwt: null,
        is_nwot: null,
        is_handmade: null,
        is_vintage: isVintageLabel(title, slug),
        is_promoted: null,
        bundle_discount: null,

        position,
        detailsFetched: false,
    };
}

export function mapDetail(
    p: Record<string, unknown>,
    resolveDesigner: DesignerNameResolver,
): ListingDetailsRecord {
    const href = s(p.href);
    const links = obj(p.links);
    const price = priceInfo(p);
    const { main, all } = imageUrls(p);
    const path = pathParts(href);
    const status = statusOf(p);
    const title = s(p.name);
    const slug = s(p.slug);
    const colors = colorNames(p);
    const brandId = s(links?.designer);

    return {
        featureType: 'listing_details',
        scrapedAt: nowIso(),
        url: href ?? 'https://www.therealreal.com/',
        item_id: s(p.id),
        sku: s(p.sku),
        item_url: href ?? '',
        title,
        description: stripHtml(s(p.description)),
        main_image_url: main,
        additional_image_urls: all.slice(1),
        status,
        slug,

        current_price: price.current,
        original_price: price.original,
        msrp_price: price.msrp,
        currency: price.currency,
        discount_percentage: price.discountPct,
        price_drop_amount: price.dropAmount,
        shipping_cost: null,
        shipping_discount: null,
        free_shipping: null,
        lowest_offer_accepted: null,

        brand: resolveDesigner(brandId),
        brand_id: brandId,
        size: sizeOf(p),
        condition: s(p.condition),
        category: path.category,
        department: path.department,
        subcategory: path.subcategory,
        color: colors[0] ?? null,
        colors,
        style_tags: colors.slice(1),
        pattern: null,
        material: null,
        item_specifics: specifics(p),
        quantity_available: parseNumber(p.quantity),

        created_at: null,
        updated_at: null,
        sold_at: null,
        last_price_drop_at: null,
        time_since_listed: null,
        is_newly_listed: null,

        likes_count: null,
        shares_count: null,
        comments_count: null,
        is_sold: status === 'sold',
        number_of_offers: null,

        seller_username: null,
        seller_id: null,
        seller_display_name: null,
        seller_avatar_url: null,
        seller_location: null,
        seller_rating: null,
        seller_love_notes_count: null,
        seller_items_sold: null,
        seller_closet_size: null,
        seller_response_rate: null,
        seller_verified: null,
        seller_last_active: null,
        seller_bundle_discount_percentage: null,

        item_location: null,
        ships_from: null,
        ships_to: null,
        local_pickup_available: null,

        is_nwt: null,
        is_nwot: null,
        is_handmade: null,
        is_vintage: isVintageLabel(title, slug),
        is_authentic: true,
        is_promoted: null,
        accepts_offers: null,
        bundle_discount: null,
        hashtags: [],
        related_listings: [],
        party_name: null,
    };
}

/**
 * Merge a full detail record into the SAME search card — one row per listing,
 * never a duplicate, never filtered out. Sets detailsFetched: true.
 */
export function enrichSearchCard(
    base: ListingSearchRecord,
    detailProduct: Record<string, unknown>,
    resolveDesigner: DesignerNameResolver,
): ListingSearchRecord {
    const detail = mapDetail(detailProduct, resolveDesigner);
    return {
        ...base,
        title: detail.title ?? base.title,
        description: detail.description ?? base.description,
        main_image_url: detail.main_image_url ?? base.main_image_url,
        additional_image_urls: detail.additional_image_urls.length
            ? detail.additional_image_urls
            : base.additional_image_urls,
        status: detail.status ?? base.status,
        current_price: detail.current_price ?? base.current_price,
        original_price: detail.original_price ?? base.original_price,
        msrp_price: detail.msrp_price ?? base.msrp_price,
        currency: detail.currency ?? base.currency,
        discount_percentage: detail.discount_percentage ?? base.discount_percentage,
        price_drop_amount: detail.price_drop_amount ?? base.price_drop_amount,
        brand: detail.brand ?? base.brand,
        size: detail.size ?? base.size,
        condition: detail.condition ?? base.condition,
        category: detail.category ?? base.category,
        department: detail.department ?? base.department,
        subcategory: detail.subcategory ?? base.subcategory,
        color: detail.color ?? base.color,
        style_tags: detail.style_tags.length ? detail.style_tags : base.style_tags,
        is_vintage: detail.is_vintage ?? base.is_vintage,
        is_sold: detail.is_sold,
        detailsFetched: true,
    } as ListingSearchRecord;
}

export function mapClosetItem(
    p: Record<string, unknown>,
    sellerUsername: string,
    position: number,
    resolveDesigner: DesignerNameResolver,
): ClosetListingsRecord {
    const href = s(p.href);
    const links = obj(p.links);
    const price = priceInfo(p);
    const { main, all } = imageUrls(p);
    const path = pathParts(href);
    const status = statusOf(p);

    return {
        featureType: 'closet_listings',
        scrapedAt: nowIso(),
        url: href ?? 'https://www.therealreal.com/',
        seller_username: sellerUsername,
        item_id: s(p.id),
        sku: s(p.sku),
        item_url: href ?? '',
        title: s(p.name),
        description: null,
        main_image_url: main,
        additional_image_urls: all.slice(1),
        status,

        current_price: price.current,
        original_price: price.original,
        currency: price.currency,
        discount_percentage: price.discountPct,
        free_shipping: null,

        brand: resolveDesigner(s(links?.designer)),
        size: sizeOf(p),
        condition: s(p.condition),
        color: colorNames(p)[0] ?? null,
        category: path.category,
        department: path.department,

        likes_count: null,
        created_at: null,
        is_sold: status === 'sold',
        position,
    };
}

export function mapDesignerProfile(
    designer: DesignerEntry,
    activeCount: number | null,
    soldCount: number | null,
): SellerProfileRecord {
    return {
        featureType: 'seller_profile',
        scrapedAt: nowIso(),
        url: `https://www.therealreal.com/designers/${designer.slug}`,
        seller_username: designer.slug,
        seller_id: designer.id,
        display_name: designer.name,
        full_name: designer.name,
        bio: null,
        followers: null,
        following: null,
        total_sales: soldCount,
        total_listings: activeCount,
        total_likes: null,
        total_earnings: null,
        rating: null,
        love_notes_count: null,
        avatar_url: null,
        city: null,
        state: null,
        is_verified: null,
        last_active: null,
        member_since: null,
        shoe_size: null,
        dress_size: null,
    };
}

export function mapSoldItem(
    p: Record<string, unknown>,
    sellerUsername: string | null,
    position: number,
    resolveDesigner: DesignerNameResolver,
): SoldHistoryRecord {
    const href = s(p.href);
    const links = obj(p.links);
    const price = priceInfo(p);
    const { main, all } = imageUrls(p);
    const title = s(p.name);
    const colors = colorNames(p);

    return {
        featureType: 'sold_history',
        scrapedAt: nowIso(),
        url: href ?? 'https://www.therealreal.com/',
        seller_username: sellerUsername,
        item_id: s(p.id),
        sku: s(p.sku),
        item_url: href ?? '',
        title,
        description: null,
        main_image_url: main,
        additional_image_urls: all.slice(1),
        current_price: price.current,
        original_price: price.original,
        msrp_price: price.msrp,
        currency: price.currency,
        discount_percentage: price.discountPct,
        brand: resolveDesigner(s(links?.designer)),
        size: sizeOf(p),
        condition: s(p.condition),
        color: colors[0] ?? null,
        likes_count: null,
        created_at: null,
        sold_at: null,
        position,
    };
}

/** Catalog card → Scrape By URL row (pageType set by the feature). */
export function mapUrlRow(
    card: ListingSearchRecord,
    pageType: string,
    sourceUrl: string,
): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: sourceUrl,
        pageType,
        item_id: card.item_id,
        sku: card.sku,
        title: card.title,
        current_price: card.current_price,
        original_price: card.original_price,
        msrp_price: card.msrp_price,
        currency: card.currency,
        discount_percentage: card.discount_percentage,
        status: card.status,
        brand: card.brand,
        size: card.size,
        condition: card.condition,
        category: card.category,
        department: card.department,
        main_image_url: card.main_image_url,
        additional_image_urls: card.additional_image_urls,
        likes_count: card.likes_count,
        seller_username: card.seller_username,
        data: {},
    };
}

