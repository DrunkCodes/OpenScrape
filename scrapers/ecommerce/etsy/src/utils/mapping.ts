import { load } from 'cheerio';
import type { CatalogPage, FeatureType, ListingRecord, ShopRecord } from '../types.js';
export function cleanEtsyUrl(value: string): string {
    const url = new URL(value, 'https://www.etsy.com');
    if (!['etsy.com', 'www.etsy.com'].includes(url.hostname) || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid target');
    return `https://www.etsy.com${url.pathname}`;
}
export function listingId(value: string): string | null { return value.match(/\/listing\/(\d+)/)?.[1] ?? null; }
export function shopName(value: string): string | null { return value.match(/\/shop\/([A-Za-z0-9]+)/)?.[1] ?? null; }
export function numberOrNull(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(String(value).replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
}
export function partialListing(url: string, featureType: FeatureType = 'listing_details'): ListingRecord {
    const canonical = cleanEtsyUrl(url);
    return { featureType, recordType: 'listing', scrapedAt: new Date().toISOString(), url: canonical,
        item_id: listingId(canonical) ?? '', item_url: canonical, title: null, description: null,
        main_image_url: null, additional_image_urls: [], current_price: null, original_price: null,
        currency: null, discount_percentage: null, status: null, free_shipping: null,
        seller_shop_name: null, seller_id: null, seller_url: null, rating: null, review_count: null,
        category: null, materials: [], position: 0, search_keyword: null, sold_at: null, detailsFetched: false };
}
function structured(body: string): Record<string, any>[] {
    const $ = load(body); const result: Record<string, any>[] = [];
    const visit = (value: any): void => {
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === 'object') { result.push(value); if (value['@graph']) visit(value['@graph']); }
    };
    $('script[type="application/ld+json"]').each((_i, el) => { try { visit(JSON.parse($(el).text())); } catch { /* missing optional fields */ } });
    return result;
}
export function parseCatalog(body: string, pageUrl: string, sold = false): CatalogPage {
    const $ = load(body); const rows = new Map<string, ListingRecord>();
    const currency = structured(body).flatMap((j) => j.itemListElement ?? []).find((j: any) => j.item?.offers?.priceCurrency)?.item.offers.priceCurrency ?? null;
    $('[data-listing-card-v2][data-listing-id]').each((_i, el) => {
        const card = $(el); const link = card.find('a[href*="/listing/"]').first();
        const href = link.attr('href'); if (!href) return;
        let row: ListingRecord; try { row = partialListing(href); } catch { return; }
        if (!row.item_id || rows.has(row.item_id)) return;
        const text = card.text().replace(/\s+/g, ' ').trim();
        row.title = link.attr('title') || card.find('h2,h3').first().text().trim() || null;
        row.main_image_url = card.find('img').first().attr('src') ?? null;
        row.current_price = sold ? null : numberOrNull(card.find('.currency-value').first().text());
        row.original_price = sold ? null : numberOrNull(card.find('.wt-text-strikethrough .currency-value').first().text());
        row.currency = row.current_price === null ? null : currency ?? (text.includes('£') ? 'GBP' : text.includes('CA$') ? 'CAD' : text.includes('$') ? 'USD' : null);
        row.status = sold ? 'sold' : 'available';
        row.free_shipping = /free shipping|free delivery/i.test(text) ? true : null;
        row.seller_id = card.attr('data-shop-id') ?? null;
        const sellerLink = card.find('a[href*="/shop/"]').first().attr('href');
        row.seller_shop_name = sellerLink ? shopName(sellerLink) : null;
        row.rating = numberOrNull(card.find('input[name="rating"]').attr('value'));
        row.review_count = numberOrNull(text.match(/\(([\d,]+)\)/)?.[1]);
        rows.set(row.item_id, row);
    });
    if (!sold) for (const data of structured(body)) for (const entry of data.itemListElement ?? []) {
        const item = entry.item; if (!item?.url || !listingId(item.url)) continue;
        let base: ListingRecord; try { base = rows.get(listingId(item.url)!) ?? partialListing(item.url); } catch { continue; }
        const offer = Array.isArray(item.offers) ? item.offers[0] : item.offers ?? {};
        base.title = load(`<span>${item.name ?? ''}</span>`).text() || base.title;
        base.main_image_url = (Array.isArray(item.image) ? item.image[0] : item.image) ?? base.main_image_url;
        base.current_price = numberOrNull(offer.price) ?? base.current_price;
        base.original_price = numberOrNull(offer.priceSpecification?.price) ?? base.original_price;
        base.currency = offer.priceCurrency ?? base.currency;
        // Etsy's card brand label is the shop name, not a manufacturer brand.
        base.seller_shop_name = item.brand?.name ?? base.seller_shop_name;
        base.status = /OutOfStock|SoldOut/.test(offer.availability ?? '') ? 'unavailable' : 'available';
        rows.set(base.item_id, base);
    }
    for (const row of rows.values()) {
        row.seller_url = row.seller_shop_name ? `https://www.etsy.com/shop/${row.seller_shop_name}` : null;
        row.discount_percentage = row.original_price && row.current_price !== null ? Math.round((1 - row.current_price / row.original_price) * 10000) / 100 : null;
    }
    const currentPage = Number(new URL(pageUrl).searchParams.get('page') ?? 1);
    const hasMore = $('a[href]').toArray().some((el) => {
        try { const next = new URL($(el).attr('href')!, pageUrl); return next.pathname === new URL(pageUrl).pathname && Number(next.searchParams.get('page')) > currentPage; } catch { return false; }
    });
    return { listings: [...rows.values()], hasMore };
}
export function parseShop(body: string, name: string, pageUrl: string): ShopRecord {
    const $ = load(body); const org = structured(body).find((j) => j['@type'] === 'Organization') ?? {};
    $('script,style,noscript').remove(); const text = $('body').text().replace(/\s+/g, ' ');
    if (!org.name && !$('h1').text().includes(name)) throw new Error('Unavailable shop');
    return { featureType: 'seller_profile', recordType: 'shop', scrapedAt: new Date().toISOString(), url: cleanEtsyUrl(pageUrl),
        detailsFetched: true, seller_shop_name: name, seller_id: $('[data-shop-id]').first().attr('data-shop-id') ?? null,
        display_name: org.name ?? name, description: org.description ?? null, location: org.location ?? null,
        avatar_url: org.logo ?? null, rating: numberOrNull(org.aggregateRating?.ratingValue), review_count: numberOrNull(org.aggregateRating?.reviewCount),
        total_sales: numberOrNull(text.match(/([\d,]+)\s+Sales/i)?.[1]), total_listings: numberOrNull(text.match(/All\s*\(?([\d,]+)\)?\s*(?:On sale|All)/)?.[1]),
        admirers: numberOrNull(text.match(/([\d,]+)\s+Admirers/i)?.[1]), member_since: text.match(/On Etsy since\s+(\d{4})/)?.[1] ?? null };
}
export function parseDetails(body: string, url: string): ListingRecord {
    const product = structured(body).find((j) => j['@type'] === 'Product');
    if (!product) throw new Error('Unavailable listing');
    const base = partialListing(url); const offer = Array.isArray(product.offers) ? product.offers[0] : product.offers ?? {};
    const images = Array.isArray(product.image) ? product.image : product.image ? [product.image] : [];
    return { ...base, title: product.name ?? null, description: product.description ? load(`<span>${product.description}</span>`).text() : null,
        main_image_url: images[0] ?? null, additional_image_urls: images.slice(1), current_price: numberOrNull(offer.price),
        original_price: numberOrNull(offer.priceSpecification?.price), currency: offer.priceCurrency ?? null,
        status: /OutOfStock|SoldOut/.test(offer.availability ?? '') ? 'unavailable' : 'available',
        rating: numberOrNull(product.aggregateRating?.ratingValue), review_count: numberOrNull(product.aggregateRating?.reviewCount),
        category: typeof product.category === 'string' ? product.category : null, detailsFetched: true };
}
