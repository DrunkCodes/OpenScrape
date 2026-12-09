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

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

const CDN_BASE = 'https://di2ponv0v5otw.cloudfront.net';

function listingUrl(id: string | null): string { return id ? `https://poshmark.com/listing/-${id}` : 'https://poshmark.com/'; }
function closetUrl(u: string): string { return `https://poshmark.com/closet/${u}`; }

/** Picture records carry storage paths and ready URLs; prefer the full-size variant. */
function pictureUrl(pic: unknown): string | null {
    const p = obj(pic);
    if (!p) return null;
    if (typeof p.url_large === 'string' && p.url_large) return p.url_large;
    if (typeof p.url === 'string' && p.url) return p.url;
    if (typeof p.path_large === 'string' && p.path_large) return `${CDN_BASE}/${p.path_large}`;
    if (typeof p.path === 'string' && p.path) {
        const path = p.path.replace(/\b(m|s)_/, 'l_');
        return `${CDN_BASE}/${path}`;
    }
    return null;
}

function imgUrls(pics: unknown[], cover?: Record<string, unknown>): string[] {
    const urls: string[] = [];
    const coverUrl = pictureUrl(cover);
    if (coverUrl) urls.push(coverUrl);
    for (const p of pics) {
        const u = pictureUrl(p);
        if (u && !urls.includes(u)) urls.push(u);
    }
    return urls;
}

function cond(code: unknown): string | null {
    const c = String(code ?? '').toLowerCase().trim();
    const m: Record<string, string> = { nwt: 'New With Tags', nwot: 'New Without Tags', g: 'Good', ug: 'Good', e: 'Excellent', p: 'Poor' };
    return m[c] || (typeof code === 'string' ? code : null);
}

function catalog(c: Record<string, unknown> | undefined) {
    if (!c) return { category: null, department: null, subcategory: null };
    const d = obj(c.department_obj), ca = obj(c.category_obj);
    const f = arr(c.category_feature_objs);
    return { department: d?.display ? String(d.display) : null, category: ca?.display ? String(ca.display) : null, subcategory: f[0] ? String(obj(f[0])?.display ?? '') : null };
}

function shipping(p: Record<string, unknown> | undefined) {
    const msgs = arr(p?.shipping) as Array<Record<string, string>>;
    let cost: number | null = 6.49, free = false, discount: string | null = null;
    for (const m of msgs) {
        const msg = m.message || '';
        if (msg.toLowerCase().includes('free')) { free = true; cost = 0; }
        const pm = msg.match(/\$(\d+\.?\d*)\s*[Ss]hip/);
        if (pm) cost = Number.parseFloat(pm[1]);
    }
    return { shipping_cost: cost, free_shipping: free, shipping_discount: discount };
}

function bundleDiscount(p: Record<string, unknown> | undefined): string | null {
    const msgs = arr(p?.seller_discount) as Array<Record<string, string>>;
    for (const m of msgs) { if (m.message) return m.message; } return null;
}

function hashtags(t: unknown): string[] {
    if (typeof t !== 'string') return [];
    return [...new Set((t.match(/#[\w']+/g) ?? []).map((h) => h.toLowerCase()))];
}

function pricePair(item: Record<string, unknown>) {
    const opa = obj(item.original_price_amount);
    const pa = obj(item.price_amount);
    const price = parseNumber(pa?.val) ?? parseNumber(item.price) ?? parseNumber(item.current_price);
    const origPrice = parseNumber(opa?.val) ?? parseNumber(item.original_price);
    // Original price of 0 means "no markdown baseline"
    const orig = origPrice != null && origPrice > 0 ? origPrice : null;
    const discount = (price != null && orig != null && orig > price) ? Math.round((1 - price / orig) * 100) : null;
    const drop = (orig != null && price != null && orig > price) ? Math.round((orig - price) * 100) / 100 : null;
    return { price, origPrice: orig, discount, drop, currency: s(pa?.currency_code) || s(opa?.currency_code) || 'USD' };
}

function colorsArr(item: Record<string, unknown>): { color: string | null; colors: string[] } {
    const cols = arr(item.colors).map((c) => s(obj(c)?.name)).filter((x): x is string => !!x);
    return { color: cols[0] ?? s(item.color), colors: cols };
}

function isSoldStatus(item: Record<string, unknown>): boolean {
    return s(item.status) === 'sold' || s(obj(item.inventory)?.status) === 'sold';
}

/** Common engagement counts shared by the search, closet, and sold schemas. */
function engagement(item: Record<string, unknown>) {
    const agg = obj(item.aggregates);
    return {
        likes: parseNumber(item.like_count) ?? parseNumber(agg?.likes) ?? parseNumber(item.num_likes) ?? parseNumber(item.likes_count),
        shares: parseNumber(item.share_count) ?? parseNumber(agg?.shares),
        comments: parseNumber(item.comment_count) ?? parseNumber(agg?.comments),
    };
}

/** Seller identity shared by the search, closet, and sold schemas. */
function creatorInfo(item: Record<string, unknown>) {
    const seller = obj(item.seller);
    return {
        username: s(item.creator_username) ?? s(seller?.username) ?? s(item.seller_username),
        id: s(item.creator_id) ?? s(seller?.id),
        displayName: s(item.creator_display_handle) ?? s(item.creator_full_name) ?? s(seller?.full_name),
        avatar: s(item.creator_picture_url) ?? (seller?.avatar ? String(seller.avatar) : null),
    };
}

/* ── Search ───────────────────────────────────────────────── */

export function mapSearchItem(item: Record<string, unknown>, position: number): ListingSearchRecord {
    const id = s(item.id) || s(item.listing_id);
    const cs = obj(item.cover_shot), pics = arr(item.pictures).length ? arr(item.pictures) : arr(item.inventory_photos), cat = obj(item.catalog);
    const { color, colors: _colors } = colorsArr(item);
    const { price, origPrice, discount, drop, currency } = pricePair(item);
    const seller = creatorInfo(item);
    const isSold = isSoldStatus(item);
    const condRaw = s(item.condition);
    const categoryInfo = catalog(cat);
    const eng = engagement(item);
    const inv = obj(item.inventory);
    const sizeQ = arr(inv?.size_quantities);
    const szObj = obj(obj(sizeQ[0])?.size_obj);
    const departmentObj = obj(item.department), categoryV2 = obj(item.category_v2);
    const styleTags = arr(item.style_tags).filter((t): t is string => typeof t === 'string');
    return {
        featureType: 'listing_search', scrapedAt: nowIso(), url: listingUrl(id),
        item_id: id, item_url: listingUrl(id),
        title: s(item.title) || s(item.description)?.split('\n')[0]?.trim()?.slice(0, 180) || null,
        description: s(item.description)?.slice(0, 280) || null,
        main_image_url: pictureUrl(cs) ?? pictureUrl(item.picture_url),
        additional_image_urls: imgUrls(pics, cs),
        status: isSold ? 'sold' : (s(obj(item.inventory)?.status) as ItemStatus) ?? (s(item.status) as ItemStatus), slug: null,
        current_price: price, original_price: origPrice, currency,
        discount_percentage: discount, price_drop_amount: drop,
        shipping_cost: null, shipping_discount: null, free_shipping: null, accepts_offers: item.has_offer === true ? true : null,
        brand: s(item.brand) ?? s(obj(item.brand_obj)?.display), size: s(item.size) ?? (szObj?.display ? String(szObj.display) : null), condition: cond(item.condition),
        category: categoryInfo.category ?? (categoryV2?.display ? String(categoryV2.display) : null),
        department: categoryInfo.department ?? (departmentObj?.display ? String(departmentObj.display) : null),
        subcategory: categoryInfo.subcategory,
        color, style_tags: styleTags.length ? styleTags : arr(item.tags).filter((t): t is string => typeof t === 'string'),
        pattern: s(item.pattern), material: s(item.material),
        created_at: s(item.created_at) ?? s(item.first_published_at), updated_at: s(item.updated_at),
        scraped_at: nowIso(),
        likes_count: eng.likes,
        shares_count: eng.shares, comments_count: eng.comments,
        is_sold: isSold, number_of_offers: parseNumber(item.active_buyer_offer_count),
        seller_username: seller.username,
        seller_id: seller.id,
        seller_display_name: seller.displayName,
        seller_avatar_url: seller.avatar, seller_rating: null, seller_love_notes_count: null,
        seller_items_sold: null, seller_closet_size: null,
        seller_location: null,
        seller_verified: null, seller_last_active: null,
        is_nwt: condRaw?.toLowerCase() === 'nwt', is_nwot: condRaw?.toLowerCase() === 'nwot',
        is_handmade: null, is_vintage: null, is_promoted: null, bundle_discount: null,
        position, detailsFetched: false,
    };
}

/* ── Listing detail (from the listing page payload) ────────── */

export function mapListingDetailFromState(
    ld: Record<string, unknown>, lister: Record<string, unknown> | undefined,
    pres: Record<string, unknown> | undefined, url: string,
): ListingDetailsRecord {
    const id = s(ld.id), cs = obj(ld.cover_shot), pics = arr(ld.pictures), cat = obj(ld.catalog);
    const inv = obj(ld.inventory), sizeQ = arr(inv?.size_quantities);
    const sz0 = obj(sizeQ[0]), szObj = obj(sz0?.size_obj);
    const { color, colors } = colorsArr(ld);
    const opa = obj(ld.original_price_amount);
    const price = parseNumber(obj(ld.price_amount)?.val) ?? parseNumber(obj(ld.current_price_amount)?.val);
    // Original price of 0 means "no markdown baseline"
    const origRaw = parseNumber(opa?.val);
    const origPrice = origRaw != null && origRaw > 0 ? origRaw : null;
    const discount = (price != null && origPrice != null && origPrice > price) ? Math.round((1 - price / origPrice) * 100) : null;
    const drop = (origPrice != null && price != null && origPrice > price) ? Math.round((origPrice - price) * 100) / 100 : null;
    const ship = shipping(pres), bd = bundleDiscount(pres);
    const invStatus = s(inv?.status), isSold = invStatus === 'sold';
    const createdAt = s(ld.created_at) || s(cs?.created_at), updatedAt = s(ld.updated_at);
    let timeSince: string | null = null;
    if (createdAt) {
        const ts = new Date(createdAt).getTime();
        if (Number.isFinite(ts)) {
            const d = Math.floor((Date.now() - ts) / 86400000);
            timeSince = d > 30 ? `${Math.floor(d / 30)} months` : `${d} days`;
        }
    }
    const lAgg = obj(lister?.aggregates), lProf = obj(lister?.profile_v2);
    const listerCreator = lister ? creatorInfo({ seller: lister, ...lister }) : undefined;
    const sellerUsername = listerCreator?.username ?? s((lister as Record<string, unknown> | undefined)?.username);
    const city = lProf?.city ? String(lProf.city) : null, st = lProf?.state ? String(lProf.state) : null;
    const location = [city, st].filter(Boolean).join(', ') || null;
    const status: ItemStatus = isSold ? 'sold' : (invStatus as ItemStatus);
    const categoryInfo = catalog(cat);
    return {
        featureType: 'listing_details', scrapedAt: nowIso(), url,
        item_id: id, item_url: url,
        title: s(ld.title) || s(ld.description)?.split('\n')[0]?.trim()?.slice(0, 180) || null,
        description: s(ld.description),
        main_image_url: pictureUrl(cs), additional_image_urls: imgUrls(pics, cs),
        status, slug: s(ld.slug),
        current_price: price, original_price: origPrice, currency: s(opa?.currency_code) || 'USD',
        discount_percentage: discount, price_drop_amount: drop,
        shipping_cost: ship.shipping_cost, shipping_discount: ship.shipping_discount,
        free_shipping: ship.free_shipping, lowest_offer_accepted: null,
        brand: s(ld.brand) ?? s(obj(ld.brand_obj)?.display), brand_id: s(ld.brand_id),
        size: szObj?.display ? String(szObj.display) : null, condition: cond(ld.condition),
        category: categoryInfo.category, department: categoryInfo.department, subcategory: categoryInfo.subcategory,
        color, colors, style_tags: arr(ld.style_tags).filter((t): t is string => typeof t === 'string').length
            ? arr(ld.style_tags).filter((t): t is string => typeof t === 'string')
            : arr(ld.tags).filter((t): t is string => typeof t === 'string'),
        pattern: s(ld.pattern), material: s(ld.material), item_specifics: null,
        quantity_available: sz0?.quantity_available != null ? Number(sz0.quantity_available) : null,
        created_at: createdAt, updated_at: updatedAt,
        sold_at: isSold ? (s(inv?.status_changed_at) || updatedAt) : null,
        last_price_drop_at: lAgg?.seller_latest_price_drop ? String(lAgg.seller_latest_price_drop) : null,
        time_since_listed: timeSince,
        is_newly_listed: createdAt
            ? Number.isFinite(new Date(createdAt).getTime())
                ? (Date.now() - new Date(createdAt).getTime()) < 7 * 86400000
                : null
            : null,
        likes_count: parseNumber(ld.number_of_likes) ?? parseNumber(ld.like_count) ?? parseNumber(obj(ld.aggregates)?.likes),
        shares_count: parseNumber(ld.share_count) ?? parseNumber(obj(ld.aggregates)?.shares),
        comments_count: parseNumber(ld.number_of_comments) ?? parseNumber(ld.comment_count) ?? parseNumber(obj(ld.aggregates)?.comments), is_sold: isSold, number_of_offers: parseNumber(ld.active_buyer_offer_count),
        seller_username: sellerUsername ?? s(ld.creator_username), seller_id: s(ld.creator_id) ?? s(lister?.id),
        seller_display_name: listerCreator?.displayName ?? (lister?.full_name ? String(lister.full_name) : null),
        seller_avatar_url: listerCreator?.avatar ?? null, seller_location: location,
        seller_rating: null, seller_love_notes_count: null,
        seller_items_sold: lAgg?.posts ? Number(lAgg.posts) : null,
        seller_closet_size: lAgg?.posts ? Number(lAgg.posts) : null,
        seller_response_rate: null, seller_verified: null,
        seller_last_active: lAgg?.last_active_date ? String(lAgg.last_active_date) : null,
        seller_bundle_discount_percentage: bd,
        item_location: location, ships_from: location, ships_to: 'US', local_pickup_available: false,
        is_nwt: s(ld.condition)?.toLowerCase() === 'nwt', is_nwot: s(ld.condition)?.toLowerCase() === 'nwot',
        is_handmade: null, is_vintage: null, is_authentic: null, is_promoted: null,
        accepts_offers: null, bundle_discount: bd, hashtags: hashtags(ld.description),
        related_listings: [], party_name: null,
    };
}

/* ── Closet ────────────────────────────────────────────────── */

export function mapClosetItem(item: Record<string, unknown>, sellerUsername: string, position: number): ClosetListingsRecord {
    const id = s(item.id) || s(item.listing_id), cs = obj(item.cover_shot),
        pics = arr(item.pictures).length ? arr(item.pictures) : arr(item.inventory_photos), cat = obj(item.catalog);
    const { color } = colorsArr(item);
    const { price, origPrice, discount, currency } = pricePair(item);
    const isSold = isSoldStatus(item);
    const categoryInfo = catalog(cat);
    const eng = engagement(item);
    const creator = creatorInfo(item);
    return {
        featureType: 'closet_listings', scrapedAt: nowIso(), url: listingUrl(id), seller_username: sellerUsername ?? creator.username ?? '',
        item_id: id, item_url: listingUrl(id),
        title: s(item.title) || s(item.description)?.split('\n')[0]?.trim()?.slice(0, 180) || null,
        description: s(item.description)?.slice(0, 280) || null,
        main_image_url: pictureUrl(cs), additional_image_urls: imgUrls(pics, cs),
        status: isSold ? 'sold' : (s(obj(item.inventory)?.status) as ItemStatus) ?? (s(item.status) as ItemStatus),
        current_price: price, original_price: origPrice, currency, discount_percentage: discount, free_shipping: null,
        brand: s(item.brand) ?? s(obj(item.brand_obj)?.display), size: s(item.size), condition: cond(item.condition), color,
        category: categoryInfo.category, department: categoryInfo.department,
        likes_count: eng.likes, created_at: s(item.created_at) ?? s(item.first_published_at), is_sold: isSold, position,
    };
}

/* ── Sold comps ───────────────────────────────────────────── */

export function mapSoldItem(item: Record<string, unknown>, sellerUsername: string, position: number): SoldHistoryRecord {
    const id = s(item.id) || s(item.listing_id), cs = obj(item.cover_shot),
        pics = arr(item.pictures).length ? arr(item.pictures) : arr(item.inventory_photos);
    const { color } = colorsArr(item);
    const { price, origPrice, discount, currency } = pricePair(item);
    const creator = creatorInfo(item);
    const eng = engagement(item);
    return {
        featureType: 'sold_history', scrapedAt: nowIso(), url: listingUrl(id), seller_username: sellerUsername ?? creator.username ?? '',
        item_id: id, item_url: listingUrl(id),
        title: s(item.title) || s(item.description)?.split('\n')[0]?.trim()?.slice(0, 180) || null,
        description: s(item.description)?.slice(0, 280) || null,
        main_image_url: pictureUrl(cs), additional_image_urls: imgUrls(pics, cs),
        current_price: price, original_price: origPrice, currency, discount_percentage: discount,
        brand: s(item.brand) ?? s(obj(item.brand_obj)?.display), size: s(item.size), condition: cond(item.condition), color,
        likes_count: eng.likes,
        created_at: s(item.created_at) ?? s(item.first_published_at),
        sold_at: s(item.sold_at) || s(item.status_changed_at) || s(obj(item.inventory)?.status_changed_at), position,
    };
}

/* ── Profile ───────────────────────────────────────────────── */

export function mapUserProfile(data: Record<string, unknown>, username: string): SellerProfileRecord {
    const agg = obj(data.aggregates), prof = obj(data.profile_v2), prof_ = obj(data.profile);
    const followersRaw = agg?.followers ?? data.followers;
    const followers = typeof followersRaw === 'number'
        ? followersRaw
        : parseNumber(s(followersRaw)?.replace(/[^\d]/g, ''));
    const city = prof?.city ? String(prof.city) : null;
    const state = prof?.state ? String(prof.state) : null;
    return {
        featureType: 'seller_profile', scrapedAt: nowIso(), url: closetUrl(username),
        seller_username: username, seller_id: s(data.id),
        display_name: data.full_name ? String(data.full_name) : s(data.display_handle) || username,
        full_name: data.full_name ? String(data.full_name) : null,
        bio: prof?.description ? String(prof.description) : null,
        followers,
        following: agg?.following != null ? Number(agg.following) : null,
        total_sales: agg?.seller_earnings != null ? Number(agg.seller_earnings) : null,
        total_listings: agg?.posts != null ? Number(agg.posts) : null,
        total_likes: agg?.likes != null ? Number(agg.likes) : null,
        total_earnings: agg?.seller_earnings != null ? Number(agg.seller_earnings) : null,
        rating: null, love_notes_count: null, avatar_url: null,
        city,
        state,
        is_verified: null, last_active: s(agg?.last_active_date) ?? s(data.last_active_at),
        member_since: s(agg?.user_dev_prog_start_time) ?? s(data.created_at),
        shoe_size: prof_?.shoe_size ? String(prof_.shoe_size) : null,
        dress_size: prof_?.dress_size ? String(prof_.dress_size) : null,
    };
}

/* ── URL scrape ───────────────────────────────────────────── */

export function mapUrlScrape(data: Record<string, unknown>, url: string): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url', scrapedAt: nowIso(), url, pageType: 'listing',
        item_id: s(data.id) || s(data.sku) || s(data.productID),
        title: s(data.name) || s(data.title),
        current_price: parseNumber(data.price) ?? parseNumber(data.current_price),
        original_price: parseNumber(data.original_price),
        brand: s(data.brand),
        size: s(data.size),
        likes_count: parseNumber(data.num_likes ?? data.likes_count),
        seller_username: s(obj(data.seller)?.username) ?? s(data.seller_username),
        data: {},
    };
}
