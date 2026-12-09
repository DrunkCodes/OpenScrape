import type { CheerioAPI } from 'cheerio';
import type { ProductDetailsRecord, Variant, FulfillmentInfo, WalmartCountryCode } from '../types.js';
import { buildWalmartUrl } from '../config/countries.js';
import {
    calcDiscountPercent,
    parsePrice,
    parseRating,
    parseReviewCount,
    truncateText,
    nowIso,
    pickText,
} from '../utils/parsing.js';

/**
 * Rich Walmart Product Details Parser
 * Primary source: __NEXT_DATA__ (or __APP_DATA__)
 * Fallbacks: DOM selectors, regex, meta
 */
export function parseProductDetailsPage(
    html: string,
    $: CheerioAPI,
    itemId: string,
    country: WalmartCountryCode,
    sourceUrl: string,
): ProductDetailsRecord {
    const marketplace = { currency: country === 'CA' ? 'CAD' : 'USD' };

    // 1. Parse structured Walmart page context (__NEXT_DATA__ product + idml + reviews)
    const pageContext = parseWalmartPageContext(html, itemId);
    const rawProduct = pageContext.product;
    const idml = pageContext.idml;
    const reviewsModule = pageContext.reviews;
    const productData = pageContext.fields;

    const isJunkTitle = (t: string | null) =>
        !t || /placeholder|ab test|test|carousel|boost|3grid|ingredientsplaceholder|secondaryoffer|productfeedback/i.test(t);

    // 2. Title — JSON canonical name first (data-automation-id="product-title" is often wrong on Walmart)
    let title =
        rawProduct?.name ||
        productData.title ||
        pickText($, ['h1[itemprop="name"]', 'h1']) ||
        null;

    if (isJunkTitle(title)) {
        const og = $('meta[property="og:title"]').attr('content') || $('meta[name="title"]').attr('content');
        if (og) title = og.replace(/\s*-\s*Walmart.*$/i, '').trim();
    }

    if (isJunkTitle(title)) {
        title = ($('title').text() || '').replace(/\s*-\s*Walmart.*$/i, '').trim() || null;
    }

    // Clean common trailing noise from titles
    if (title) {
        title = title.replace(/\s+(Bag|Box|Pack|oz|lb|count)\s*[\d.]*\s*(oz|lb|ct)?\s*$/i, '').trim();
        title = title.replace(/\s{2,}/g, ' ').trim();
    }

    let brand =
        rawProduct?.brand ||
        productData.brand ||
        pickText($, [
            '[data-automation-id="product-brand"]',
            '.prod-brandName',
            '#brand-name',
            'a[href*="/brand/"]',
            '[itemprop="brand"]',
        ]) ||
        null;

    // Clean common brand noise
    if (brand) {
        brand = brand.replace(/\s+(Brand|Store|Official|Shop).*$/i, '').trim();
    }

    let price = productData.currentPrice ?? parsePriceFromDom($);
    let originalPrice = productData.originalPrice ?? parseOriginalPriceFromDom($);

    const unitPrice = productData.unitPrice ?? extractUnitPrice(html, $, rawProduct);
    let unitPriceDisplay = productData.unitPriceDisplay ?? extractUnitPriceDisplay(html, $, rawProduct);
    if (!unitPriceDisplay && unitPrice && rawProduct?.priceInfo?.priceDisplayCodes?.pricePerUnitUom) {
        unitPriceDisplay = `$${unitPrice}/${rawProduct.priceInfo.priceDisplayCodes.pricePerUnitUom}`;
    }

    const savingsPercent =
        productData.discountPercent ??
        (price && originalPrice ? calcDiscountPercent(price, originalPrice) : null);

    const savingsAmount =
        price && originalPrice && originalPrice > price ? Math.round((originalPrice - price) * 100) / 100 : null;

    // Availability & Fulfillment (very rich on Walmart)
    const availabilityText =
        productData.availabilityText ||
        pickText($, [
            '[data-automation-id="fulfillment-badge"]',
            '.fulfillment-badge',
            '#availability span',
            '[data-testid="fulfillment-text"]',
        ]);

    const inStock = productData.inStock ?? extractInStock($, html, rawProduct);

    const fulfillment = extractFulfillment($, html, rawProduct) ?? productData.fulfillment;

    // Ratings — prefer reviews module, then product JSON
    const rating =
        productData.rating ??
        parseRating(String(reviewsModule?.averageOverallRating ?? reviewsModule?.roundedAverageOverallRating ?? '')) ??
        parseRating(pickText($, ['[data-automation-id="product-rating"]', '.average-rating', 'span[itemprop="ratingValue"]']));
    const reviewCount =
        productData.reviewCount ??
        parseReviewCount(String(reviewsModule?.totalReviewCount ?? '')) ??
        parseReviewCount(pickText($, ['[data-automation-id="product-review-count"]', '#customer-review-count', 'span[itemprop="reviewCount"]']));

    // Badges
    const badges = extractBadges($, html, rawProduct);

    // Seller
    const sellerName =
        rawProduct?.sellerDisplayName ||
        rawProduct?.sellerName ||
        productData.seller ||
        pickText($, [
            '[data-automation-id="product-seller"]',
            '.seller-name',
            '#sellerProfileTriggerId',
        ]) ||
        (html.includes('Sold and shipped by Walmart') ? 'Walmart' : null);

    const sellerId = rawProduct?.sellerId ?? rawProduct?.catalogSellerId ?? null;
    const isWalmartSeller = !sellerName || /walmart/i.test(sellerName) || String(sellerId) === '0';

    // Descriptions & Highlights
    const shortDescription = stripHtml(productData.description || rawProduct?.shortDescription || pickText($, ['[data-automation-id="product-short-description"]', '.prod-productShortDescription']));
    const longDescription = extractLongDescription(html, $, rawProduct, idml);
    const highlights = extractHighlights($, html, idml);

    // Specifications (key rich data point)
    const specifications = extractSpecifications($, html, idml, rawProduct);
    const dimensions = extractDimensions(specifications, html, rawProduct);

    // Media
    const { primaryImageUrl, imageUrls } = extractImages($, html, rawProduct ?? productData);

    // Variants
    const { variants, variantOptionTypes, hasVariants } = extractVariants($, html, rawProduct, country, itemId);

    // Social / Trust
    const customerPhotoCount =
        reviewsModule?.totalMediaCount ??
        extractNumber(html, /"customerPhotoCount":\s*(\d+)/i) ??
        extractNumberFromText(pickText($, ['.customer-photo-count']));
    const questionsCount =
        idml?.questions?.totalCount ??
        idml?.questionCount ??
        extractNumber(html, /"questionCount":\s*(\d+)/i) ??
        extractNumberFromText(pickText($, ['[data-automation-id="product-question-count"]']));

    // Breadcrumbs / Taxonomy
    const breadcrumbs = extractBreadcrumbs($, html);

    // Related / Frequently bought
    const relatedProducts = extractRelatedProducts($, html, pageContext);
    const frequentlyBoughtTogether = extractFrequentlyBought($, html, pageContext);

    // Model / Identifiers
    const modelNumber =
        rawProduct?.model ||
        rawProduct?.mpn ||
        productData.modelNumber ||
        extractFromSpecs(specifications, ['Model', 'Model Number', 'SKU']);

    // Build final rich record
    const record: ProductDetailsRecord = {
        featureType: 'product_details',
        country,
        url: sourceUrl || buildWalmartUrl(`/ip/${itemId}`, country),
        scrapedAt: nowIso(),
        itemId: String(itemId),

        title,
        brand,
        model: modelNumber,

        price,
        wasPrice: originalPrice,
        unitPrice,
        unitPriceDisplay,
        savingsAmount,
        savingsPercent,
        currency: marketplace.currency,

        rating,
        reviewCount,

        badges,
        isRollback: Boolean(rawProduct?.priceInfo?.priceDisplayCodes?.rollback),
        isClearance: Boolean(rawProduct?.priceInfo?.priceDisplayCodes?.clearance),
        isWalmartExclusive: badges.some(b => /exclusive/i.test(b)) || /exclusive/i.test(String(rawProduct?.name || '')),

        primaryImageUrl,
        imageUrls,

        sellerName,
        isWalmartSeller,

        fulfillment,

        inStock,
        availabilityText,

        shortDescription,
        longDescription,
        highlights,

        specifications,
        dimensions,

        variants,
        variantOptionTypes,
        hasVariants,

        customerPhotoCount,
        questionsCount,

        returnPolicy: extractReturnPolicy($, html, rawProduct),

        breadcrumbs,
        relatedProducts,
        frequentlyBoughtTogether,

        upc: rawProduct?.upc || rawProduct?.gtin || productData.upc || extractUPC(html, productData),
        modelNumber,
        sellerId,
    };

    return record;
}

// ==================== PARSERS ====================

interface WalmartPageContext {
    product: any | null;
    idml: any | null;
    reviews: any | null;
    contentLayout: any | null;
    fields: Partial<any>;
}

function parseWalmartPageContext(html: string, requestedItemId?: string): WalmartPageContext {
    const empty: WalmartPageContext = { product: null, idml: null, reviews: null, contentLayout: null, fields: {} };

    const nextMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (nextMatch) {
        try {
            const data = JSON.parse(nextMatch[1]);
            const pageData = extractPageDataRoot(data);
            let product = pageData?.product ?? extractCanonicalProduct(data);

            if (requestedItemId) {
                const matching = findProductByItemId(data, requestedItemId);
                if (matching) product = matching;
            }

            if (product) {
                return {
                    product,
                    idml: pageData?.idml ?? null,
                    reviews: pageData?.reviews ?? null,
                    contentLayout: pageData?.contentLayout ?? null,
                    fields: mapProduct(product, pageData?.reviews),
                };
            }

            const fromTree = findAndMapProduct(data);
            if (fromTree) {
                return {
                    product: null,
                    idml: pageData?.idml ?? null,
                    reviews: pageData?.reviews ?? null,
                    contentLayout: pageData?.contentLayout ?? null,
                    fields: fromTree,
                };
            }
        } catch {}
    }

    const appMatch = html.match(/<script[^>]*id=["']__APP_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (appMatch) {
        try {
            const data = JSON.parse(appMatch[1]);
            const fromTree = findAndMapProduct(data);
            if (fromTree) return { product: null, idml: null, reviews: null, contentLayout: null, fields: fromTree };
        } catch {}
    }

    return { ...empty, fields: parseFromRegex(html) };
}

function extractPageDataRoot(data: any): any | null {
    try {
        const pageProps = data?.props?.pageProps;
        const initialData = pageProps?.initialData || pageProps?.data || pageProps;
        return initialData?.data ?? initialData ?? null;
    } catch {
        return null;
    }
}

function findProductByItemId(node: any, itemId: string, depth = 0): any | null {
    if (!node || typeof node !== 'object' || depth > 7) return null;
    if (Array.isArray(node)) {
        for (const item of node) {
            const found = findProductByItemId(item, itemId, depth + 1);
            if (found) return found;
        }
        return null;
    }
    const obj = node as any;
    if ((obj.usItemId === itemId || String(obj.id) === itemId) && (obj.priceInfo || obj.name)) {
        return obj;
    }
    for (const value of Object.values(obj)) {
        const found = findProductByItemId(value, itemId, depth + 1);
        if (found) return found;
    }
    return null;
}

function extractCanonicalProduct(data: any): any | null {
    try {
        const props = data?.props;
        const pageProps = props?.pageProps;
        const initialData = pageProps?.initialData || pageProps?.data || pageProps;

        // Common paths on Walmart
        let product = initialData?.data?.product ||
                      initialData?.product ||
                      initialData?.initialData?.data?.product;

        // Sometimes nested deeper
        if (!product && initialData?.data) {
            product = findProductInObject(initialData.data);
        }

        if (product && (product.usItemId || product.id || product.name)) {
            return product;
        }
    } catch {}
    return null;
}

function findProductInObject(obj: any, depth = 0): any | null {
    if (!obj || typeof obj !== 'object' || depth > 6) return null;
    if (Array.isArray(obj)) {
        for (const item of obj) {
            const found = findProductInObject(item, depth + 1);
            if (found) return found;
        }
        return null;
    }
    if ((obj.usItemId || obj.id) && (obj.priceInfo || obj.name)) return obj;
    for (const key of Object.keys(obj)) {
        const found = findProductInObject(obj[key], depth + 1);
        if (found) return found;
    }
    return null;
}

function findAndMapProduct(node: any, depth = 0): any | null {
    if (!node || typeof node !== 'object' || depth > 8) return null;

    if (Array.isArray(node)) {
        for (const item of node) {
            const found = findAndMapProduct(item, depth + 1);
            if (found) return found;
        }
        return null;
    }

    if ((node.usItemId || node.id) && (node.priceInfo || node.name || node.price)) {
        return mapProduct(node);
    }

    for (const key of Object.keys(node)) {
        const found = findAndMapProduct(node[key], depth + 1);
        if (found) return found;
    }
    return null;
}

function mapProduct(product: any, reviewsModule?: any): Partial<any> {
    const priceInfo = product.priceInfo || {};
    const current = priceInfo.currentPrice || {};
    const was = priceInfo.wasPrice || priceInfo.listPrice || priceInfo.basePrice || {};
    const unit = priceInfo.unitPrice || priceInfo.pricePerUnit || {};

    const currentPrice = parsePrice(String(current.price ?? current.priceString ?? product.price ?? ''));
    const originalPrice = parsePrice(String(was.price ?? was.priceString ?? product.listPrice ?? ''));
    const unitPrice = parsePrice(String(unit.price ?? unit.priceString ?? priceInfo.unitPrice ?? ''));

    const avail = product.availabilityStatusV2 || {};
    const availability = String(avail.value || product.availabilityStatus || '').toLowerCase();

    let inStock: boolean | null = null;
    if (availability.includes('in_stock') || availability === 'available' || product.availabilityStatus === 'IN_STOCK') inStock = true;
    else if (availability.includes('out_of_stock') || product.availabilityStatus === 'OUT_OF_STOCK') inStock = false;

    const images = extractImageUrlsFromProduct(product);

    const unitPriceDisplay =
        unit.priceString ||
        priceInfo.priceDisplayCondition ||
        (unitPrice && priceInfo.priceDisplayCodes?.pricePerUnitUom
            ? `$${unitPrice}/${priceInfo.priceDisplayCodes.pricePerUnitUom}`
            : null);

    return {
        title: product.name || product.title,
        currentPrice,
        originalPrice: originalPrice && currentPrice && originalPrice > currentPrice ? originalPrice : null,
        unitPrice,
        unitPriceDisplay,
        discountPercent: currentPrice && originalPrice ? calcDiscountPercent(currentPrice, originalPrice) : null,
        inStock,
        productId: String(product.usItemId ?? product.id ?? ''),
        brand: product.brand,
        seller: product.sellerName || product.sellerDisplayName,
        imageUrl: product.imageInfo?.thumbnailUrl || images[0] || null,
        imageUrls: images,
        rating: parseRating(String(reviewsModule?.averageOverallRating ?? product.averageRating ?? '')),
        reviewCount: parseReviewCount(String(reviewsModule?.totalReviewCount ?? product.numberOfReviews ?? product.reviewCount ?? '')),
        description: product.shortDescription || product.detailedDescription,
        availabilityText: avail.display || product.availabilityStatus,
        currency: 'USD',
        modelNumber: product.model || product.mpn,
        upc: product.upc || product.gtin,
        shortDescription: product.shortDescription,
        fulfillment: extractFulfillmentFromProductJson(product),
    };
}

function extractFulfillmentFromProductJson(product: any): FulfillmentInfo | undefined {
    const f: FulfillmentInfo = {};
    const summaries = product.fulfillmentSummary || product.fulfillmentOptions || [];
    const labels = product.fulfillmentLabel || [];

    for (const entry of summaries) {
        const type = String(entry?.fulfillment || entry?.type || '').toUpperCase();
        if (type.includes('PICKUP')) {
            f.pickupAvailable = true;
            if (entry?.calculatedSlaDays === 0 || /today/i.test(String(entry?.fulfillmentBadge || ''))) {
                f.pickupToday = true;
            }
            f.pickupEstimate = entry?.deliveryDate || entry?.fulfillmentBadge || f.pickupEstimate || null;
        }
        if (type.includes('DELIVERY') || type.includes('SHIPPING')) {
            f.deliveryAvailable = true;
            f.deliveryEstimate = entry?.deliveryDate || entry?.fulfillmentBadge || f.deliveryEstimate || null;
            if (entry?.isExpress) f.shippingSpeed = 'Express';
            if (entry?.isFreeForWPlus) f.isWalmartPlus = true;
        }
    }

    for (const label of labels) {
        const text = String(label?.text || label?.label || label || '');
        if (/pickup today|as soon as/i.test(text)) f.pickupToday = true;
        if (/pickup/i.test(text)) f.pickupAvailable = true;
        if (/delivery|arrives|shipping/i.test(text)) f.deliveryAvailable = true;
        if (/free shipping|free delivery/i.test(text)) f.freeShipping = true;
        if (/walmart\+/i.test(text)) f.isWalmartPlus = true;
        if (!f.deliveryEstimate && text) f.deliveryEstimate = text;
    }

    const fi = product.fulfillment || {};
    const p = fi.pickup || product.pickup || {};
    const d = fi.delivery || product.delivery || {};

    f.pickupAvailable = f.pickupAvailable ?? !!(p.available || product.pickupAvailable);
    f.pickupToday = f.pickupToday ?? !!(p.today || /today|as soon/i.test(String(p.display || '')));
    f.deliveryAvailable = f.deliveryAvailable ?? !!(d.available || product.deliveryAvailable);
    f.deliveryEstimate = f.deliveryEstimate ?? d.estimate ?? d.date ?? d.display ?? null;
    f.isWalmartPlus = f.isWalmartPlus ?? !!(product.walmartPlus || fi.walmartPlus);
    f.freeShipping = f.freeShipping ?? /free shipping|free delivery/i.test(String(d.display || product.shipping || fi.shipping || ''));
    f.shipsFrom = product.sellerName || product.sellerDisplayName || null;

    return Object.values(f).some(v => v !== null && v !== undefined && v !== false) ? f : undefined;
}

function stripHtml(text: string | null | undefined): string | null {
    if (!text) return null;
    const cleaned = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return cleaned || null;
}

function parseFromRegex(html: string): Partial<any> {
    const result: any = {};

    const priceMatch = html.match(/"currentPrice"\s*:\s*\{\s*"price"\s*:\s*([\d.]+)/i) ||
        html.match(/"price":\s*([\d.]+)/i);
    if (priceMatch) result.currentPrice = parsePrice(priceMatch[1]);

    const wasMatch = html.match(/"wasPrice"\s*:\s*([\d.]+)/i) || html.match(/"listPrice":\s*([\d.]+)/i);
    if (wasMatch) result.originalPrice = parsePrice(wasMatch[1]);

    const nameMatch = html.match(/"name"\s*:\s*"((?:\\.|[^"\\])+)"/i);
    if (nameMatch) result.title = nameMatch[1].replace(/\\"/g, '"');

    const idMatch = html.match(/"usItemId"\s*:\s*"(\d+)"/i);
    if (idMatch) result.productId = idMatch[1];

    const brandMatch = html.match(/"brand"\s*:\s*"([^"]+)"/i);
    if (brandMatch) result.brand = brandMatch[1];

    return result;
}

// DOM + regex enrichment helpers

function parsePriceFromDom($: CheerioAPI): number | null {
    const candidates = [
        '[data-automation-id="product-price"] .price',
        '.price-current',
        '[itemprop="price"]',
        '.prod-price .price',
    ];
    for (const sel of candidates) {
        const p = parsePrice($(sel).first().text());
        if (p) return p;
    }
    return null;
}

function parseOriginalPriceFromDom($: CheerioAPI): number | null {
    return parsePrice(
        $('[data-automation-id="product-price"] .price-was, .price-old, .was-price').first().text()
    );
}

function extractUnitPrice(html: string, $: CheerioAPI, rawProduct?: any): number | null {
    const fromJson = rawProduct?.priceInfo?.unitPrice?.price ?? rawProduct?.priceInfo?.unitPrice;
    if (fromJson) return parsePrice(String(fromJson));

    const text = pickText($, ['.unit-price', '[data-automation-id="unit-price"]', '.price-per-unit']) || '';
    const match = text.match(/[\$€£]?\s*([\d.]+)\s*(?:\/|per)\s*(\w+)/i) || html.match(/"unitPrice"\s*:\s*\{\s*"price"\s*:\s*([\d.]+)/i);
    return match ? parsePrice(match[1]) : null;
}

function extractUnitPriceDisplay(_html: string, $: CheerioAPI, rawProduct?: any): string | null {
    const fromJson =
        rawProduct?.priceInfo?.unitPrice?.priceString ||
        rawProduct?.priceInfo?.priceDisplayCondition ||
        null;
    if (fromJson) return String(fromJson);
    return pickText($, ['.unit-price', '[data-automation-id*="unit"]']) || null;
}

function extractInStock($: CheerioAPI, _html: string, rawProduct?: any): boolean | null {
    if (rawProduct?.availabilityStatus === 'IN_STOCK') return true;
    if (rawProduct?.availabilityStatus === 'OUT_OF_STOCK') return false;

    const text = (pickText($, ['[data-automation-id="fulfillment-badge"]', '.availability']) || '').toLowerCase();
    if (text.includes('in stock') || text.includes('available')) return true;
    if (text.includes('out of stock') || text.includes('unavailable')) return false;

    if ($('#add-to-cart-button, [data-automation-id="add-to-cart"]').length > 0) return true;
    return null;
}

function extractFulfillment($: CheerioAPI, html: string, rawProduct?: any): FulfillmentInfo | undefined {
    const fromJson = rawProduct ? extractFulfillmentFromProductJson(rawProduct) : undefined;
    if (fromJson) return fromJson;

    const f: FulfillmentInfo = {};
    const pickupText = pickText($, ['[data-automation-id="pickup-badge"]', '.pickup-info']);
    f.pickupAvailable = /pickup/i.test(pickupText || html);
    f.pickupToday = /today|as soon as/i.test(pickupText || html);

    const deliveryText = pickText($, ['[data-automation-id="delivery-badge"]', '.delivery-info']);
    f.deliveryAvailable = /delivery|ship/i.test(deliveryText || html);
    f.deliveryEstimate = deliveryText || null;

    f.isWalmartPlus = /walmart\+|w\+/i.test(html);
    f.freeShipping = /free shipping|free delivery/i.test(html);

    return Object.keys(f).length > 0 ? f : undefined;
}

function extractBadges($: CheerioAPI, _html: string, rawProduct?: any): string[] {
    const badges: string[] = [];

    for (const flag of rawProduct?.badges?.flags || []) {
        if (flag?.text) badges.push(String(flag.text));
    }
    for (const tag of rawProduct?.badges?.tags || []) {
        if (typeof tag === 'string') badges.push(tag);
        else if (tag?.text) badges.push(String(tag.text));
    }

    const codes = rawProduct?.priceInfo?.priceDisplayCodes;
    if (codes?.rollback) badges.push('Rollback');
    if (codes?.clearance) badges.push('Clearance');
    if (codes?.reducedPrice) badges.push('Reduced Price');

    // DOM fallback only when JSON badges are empty
    if (!badges.length) {
        $('[data-automation-id*="badge"], .badge, .prod-badge, .sponsored-badge, .best-seller-badge').each((_, el) => {
            const t = $(el).text().trim();
            if (t && t.length < 60) badges.push(t);
        });
        if (/exclusive/i.test(String(rawProduct?.name || ''))) badges.push('Walmart Exclusive');
    }

    return [...new Set(badges)].slice(0, 12);
}

function extractHighlights($: CheerioAPI, _html: string, idml?: any): string[] {
    const highlights: string[] = [];

    for (const row of idml?.productHighlights || []) {
        if (row?.name && row?.value) highlights.push(`${row.name}: ${row.value}`);
        else if (row?.value) highlights.push(String(row.value));
    }

    const bullets = $('[data-automation-id="product-highlights"] li, #feature-bullets li, .prod-productHighlights li');
    bullets.each((_, el) => {
        const t = $(el).text().replace(/\s+/g, ' ').trim();
        if (t && t.length > 5) highlights.push(t);
    });
    return [...new Set(highlights)].slice(0, 12);
}

function extractLongDescription(html: string, $: CheerioAPI, rawProduct?: any, idml?: any): string | null {
    let desc =
        stripHtml(idml?.longDescription) ||
        stripHtml(rawProduct?.longDescription) ||
        stripHtml(rawProduct?.detailedDescription) ||
        pickText($, ['[data-automation-id="product-description"]', '#product-description', '.about-product']);

    if (!desc) {
        const match = html.match(/"detailedDescription"\s*:\s*"([^"]+)"/i) || html.match(/"longDescription"\s*:\s*"([^"]+)"/i);
        if (match) desc = match[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }
    return truncateText(desc, 2000);
}

function extractSpecifications($: CheerioAPI, html: string, idml?: any, rawProduct?: any): Record<string, string> {
    const specs: Record<string, string> = {};

    for (const row of idml?.specifications || []) {
        if (row?.name && row?.value != null && row.value !== '') {
            specs[String(row.name)] = String(row.value);
        }
    }

    const attrSources = [
        rawProduct?.attributes,
        rawProduct?.specs,
        rawProduct?.specifications,
        rawProduct?.productAttributes,
    ];

    for (const src of attrSources) {
        if (Array.isArray(src)) {
            for (const row of src) {
                if (row?.name && row?.value != null) specs[String(row.name)] = String(row.value);
            }
        } else if (src && typeof src === 'object') {
            for (const [k, v] of Object.entries(src)) {
                if ((typeof v === 'string' || typeof v === 'number') && !specs[k]) specs[k] = String(v);
            }
        }
    }

    // DOM table / list fallback
    const specSelectors = [
        '[data-automation-id="product-specs"] tr',
        '.product-specs tr',
        '.specs-table tr',
        'dl.specs dt',
        '.attribute-row',
        '[data-testid*="spec"]',
        '.product-details tr',
        'table.specs tr',
    ];

    $(specSelectors.join(', ')).each((_, el) => {
        const keyEl = $(el).find('th, dt, .attr-key, .label, .key, [data-automation-id*="label"]').first();
        const valEl = $(el).find('td, dd, .attr-value, .value, [data-automation-id*="value"]').first();
        let key = keyEl.text().trim();
        let val = valEl.text().trim() || $(el).next().text().trim();
        if (!val && $(el).is('tr')) val = $(el).find('td').last().text().trim();
        if (key && val && key.length < 80 && val.length < 300) {
            key = key.replace(/:$/, '').trim();
            if (!specs[key]) specs[key] = val;
        }
    });

    // Last resort: conservative regex only if we still have very few specs
    if (Object.keys(specs).length < 3) {
        const safeKeys = ['Flavor', 'Size', 'Count', 'Type', 'Brand', 'Package', 'Weight', 'Dimensions', 'Material', 'Color', 'Model'];
        const looseAttr = html.matchAll(/"([A-Za-z][A-Za-z ]{3,25})"\s*:\s*"([^"]{2,60})"/g);
        for (const m of looseAttr) {
            const k = m[1].trim();
            const v = m[2].trim();
            if (safeKeys.some(sk => k.toLowerCase().includes(sk.toLowerCase())) && !specs[k]) specs[k] = v;
        }
    }

    return specs;
}

function extractDimensions(specs: Record<string, string>, _html: string, rawProduct?: any) {
    const dim: any = {};

    const dimStr = specs['Assembled Product Dimensions (L x W x H)'] ||
        specs['Product Dimensions'] ||
        specs['Dimensions'] ||
        specs['Package Dimensions'] ||
        (rawProduct?.dimensions ? String(rawProduct.dimensions) : '');

    const match = dimStr.match(/([\d.]+)\s*[xX]\s*([\d.]+)\s*[xX]\s*([\d.]+)\s*(inches|in|cm|")?/i);
    if (match) {
        dim.length = parseFloat(match[1]);
        dim.width = parseFloat(match[2]);
        dim.height = parseFloat(match[3]);
        dim.unit = (match[4] || 'in').replace('"', 'in');
    }

    const weightStr = specs['Assembled Product Weight'] ||
        specs['Weight'] ||
        specs['Package Weight'] ||
        (rawProduct?.weight ? String(rawProduct.weight) : '');

    const wMatch = weightStr.match(/([\d.]+)\s*(lb|lbs|pounds|oz|kg)/i);
    if (wMatch) {
        let w = parseFloat(wMatch[1]);
        if (/oz/i.test(wMatch[2])) w /= 16;
        dim.weight = Math.round(w * 100) / 100;
    }

    return Object.keys(dim).length ? dim : undefined;
}

function extractImages($: CheerioAPI, html: string, productData: any): { primaryImageUrl: string | null; imageUrls: string[] } {
    const images = new Set<string>();

    const jsonUrls = extractImageUrlsFromProduct(productData);
    jsonUrls.forEach((u) => images.add(u));

    if (productData?.imageUrls) {
        (productData.imageUrls as string[]).forEach((u: string) => images.add(u));
    }
    if (productData?.imageUrl) images.add(productData.imageUrl);

    // Common Walmart image patterns
    $('img[src*="walmartimages"], [data-automation-id*="image"] img, .prod-hero-image img').each((_, el) => {
        const src = $(el).attr('src') || $(el).attr('data-src');
        if (src && src.includes('walmartimages')) images.add(src.replace(/(\?.*)/, ''));
    });

    // JSON image arrays
    const imgMatches = html.matchAll(/"(https?:\/\/[^"]+walmartimages\.com[^"]+\.(jpg|jpeg|png|webp))"/gi);
    for (const m of imgMatches) images.add(m[1]);

    const arr = [...images]
        .filter((u) => u.length > 20 && !/\.svg(\?|$)/i.test(u) && !/\/dfw\//i.test(u))
        .map((u) => (u.startsWith('//') ? `https:${u}` : u))
        .slice(0, 20);
    return {
        primaryImageUrl: arr[0] || null,
        imageUrls: arr,
    };
}

function extractVariants($: CheerioAPI, _html: string, rawProduct: any, country: WalmartCountryCode, baseItemId: string): {
    variants: Variant[];
    variantOptionTypes: string[];
    hasVariants: boolean;
} {
    const variants: Variant[] = [];
    const optionTypes = new Set<string>();

    for (const criterion of rawProduct?.variantCriteria || []) {
        if (criterion?.name) optionTypes.add(String(criterion.name));
    }

    const variantsMap = rawProduct?.variantsMap;
    if (variantsMap && typeof variantsMap === 'object') {
        for (const entry of Object.values(variantsMap) as any[]) {
            if (!entry || typeof entry !== 'object') continue;
            const priceInfo = entry.priceInfo || {};
            const selectedOptions: Record<string, string> = {};
            for (const opt of entry.variants || []) {
                if (opt?.name && opt?.value) selectedOptions[String(opt.name)] = String(opt.value);
            }
            for (const criterion of rawProduct?.variantCriteria || []) {
                for (const variant of criterion?.variantList || []) {
                    if (variant?.products?.includes?.(entry.id) && criterion?.name && variant?.name) {
                        selectedOptions[String(criterion.name)] = String(variant.name);
                    }
                }
            }

            const itemId = String(entry.usItemId || entry.id || '');
            variants.push({
                itemId: itemId || null,
                title: entry.productName || entry.name || null,
                price: parsePrice(String(priceInfo.currentPrice?.price ?? priceInfo.currentPrice?.priceString ?? '')),
                wasPrice: parsePrice(String(priceInfo.wasPrice?.price ?? priceInfo.listPrice?.price ?? '')),
                inStock:
                    entry.availabilityStatus === 'IN_STOCK'
                        ? true
                        : entry.availabilityStatus === 'OUT_OF_STOCK'
                          ? false
                          : null,
                imageUrl: entry.imageInfo?.thumbnailUrl || entry.imageInfo?.allImages?.[0]?.url || null,
                url: entry.productUrl
                    ? buildWalmartUrl(entry.productUrl, country)
                    : itemId
                      ? buildWalmartUrl(`/ip/${itemId}`, country)
                      : null,
                selectedOptions: Object.keys(selectedOptions).length ? selectedOptions : undefined,
            });
        }
    }

    if (!variants.length) {
        $('[data-automation-id*="variant"], .variant-option, .swatch, .prod-variant').each((_, el) => {
            const label = $(el).attr('aria-label') || $(el).text().trim();
            if (label) {
                variants.push({
                    itemId: baseItemId,
                    title: label,
                    price: null,
                    wasPrice: null,
                    inStock: null,
                    imageUrl: null,
                    url: buildWalmartUrl(`/ip/${baseItemId}`, country),
                    selectedOptions: { Option: label },
                });
            }
        });
    }

    return {
        variants: variants.slice(0, 30),
        variantOptionTypes: [...optionTypes],
        hasVariants: variants.length > 1 || optionTypes.size > 0,
    };
}

function extractBreadcrumbs($: CheerioAPI, _html: string): string[] {
    const crumbs: string[] = [];
    $('#wayfinding-breadcrumbs a, [data-automation-id="breadcrumb"] a, .breadcrumb a').each((_, el) => {
        const t = $(el).text().trim();
        if (t) crumbs.push(t);
    });
    return crumbs.length ? crumbs : ['Home'];
}

function extractRelatedProducts($: CheerioAPI, _html: string, pageContext?: WalmartPageContext) {
    const related: Array<{ itemId: string; title: string; price: number | null; url: string }> = [];
    const seen = new Set<string>();
    const currentId = String(pageContext?.product?.usItemId ?? '');

    const addProduct = (p: any) => {
        const itemId = String(p?.usItemId ?? p?.id ?? '');
        if (!itemId || itemId === currentId || seen.has(itemId)) return;
        seen.add(itemId);
        related.push({
            itemId,
            title: p?.name || p?.title || '',
            price: parsePrice(String(p?.priceInfo?.currentPrice?.price ?? p?.price ?? '')),
            url: p?.canonicalUrl || p?.productUrl || `/ip/${itemId}`,
        });
    };

    collectModuleProducts(pageContext?.contentLayout, addProduct);
    collectModuleProducts(pageContext?.idml, addProduct);

    $('[data-automation-id*="related"] a, .related-product a').slice(0, 8).each((_, el) => {
        const href = $(el).attr('href') || '';
        const id = extractItemIdFromUrl(href);
        if (id && id !== currentId && !seen.has(id)) {
            seen.add(id);
            related.push({
                itemId: id,
                title: $(el).text().trim() || $(el).find('img').attr('alt') || '',
                price: null,
                url: href.startsWith('http') ? href : `https://www.walmart.com${href}`,
            });
        }
    });

    return related.slice(0, 8);
}

function collectModuleProducts(node: any, addProduct: (p: any) => void, depth = 0): void {
    if (!node || typeof node !== 'object' || depth > 10) return;
    if (Array.isArray(node)) {
        for (const item of node) collectModuleProducts(item, addProduct, depth + 1);
        return;
    }
    if (Array.isArray(node.products)) {
        for (const p of node.products) addProduct(p);
    }
    for (const value of Object.values(node)) collectModuleProducts(value, addProduct, depth + 1);
}

function extractFrequentlyBought($: CheerioAPI, html: string, pageContext?: WalmartPageContext) {
    const fbt: Array<{ itemId: string; title: string; price: number | null; url: string }> = [];
    const seen = new Set<string>();
    const currentId = String(pageContext?.product?.usItemId ?? '');

    const addProduct = (p: any) => {
        const itemId = String(p?.usItemId ?? p?.id ?? '');
        if (!itemId || itemId === currentId || seen.has(itemId)) return;
        seen.add(itemId);
        fbt.push({
            itemId,
            title: p?.name || p?.title || '',
            price: parsePrice(String(p?.priceInfo?.currentPrice?.price ?? p?.price ?? '')),
            url: p?.canonicalUrl || p?.productUrl || `/ip/${itemId}`,
        });
    };

    collectModuleProducts(pageContext?.contentLayout, addProduct);

    if (!fbt.length) return extractRelatedProducts($, html, pageContext).slice(0, 4);
    return fbt.slice(0, 6);
}

function extractReturnPolicy($: CheerioAPI, _html: string, rawProduct?: any): string | null {
    const rp = rawProduct?.returnPolicy;
    if (rp) {
        return (
            rp.returnPolicyClarityText ||
            rp.returnPolicyText ||
            (rp.returnable && rp.returnWindow?.value
                ? `${rp.freeReturns ? 'Free ' : ''}${rp.returnWindow.value}-day returns`
                : null)
        );
    }
    return pickText($, ['[data-automation-id="return-policy"]', '.return-policy']);
}

function extractUPC(html: string, productData: any): string | null {
    return productData.upc || html.match(/"upc":\s*"(\d+)"/i)?.[1] || null;
}

function extractNumber(html: string, regex: RegExp): number | null {
    const m = html.match(regex);
    return m ? parseInt(m[1], 10) : null;
}

function extractNumberFromText(text: string | null): number | null {
    if (!text) return null;
    const m = text.match(/(\d[\d,]*)/);
    return m ? parseInt(m[1].replace(/,/g, ''), 10) : null;
}

function extractFromSpecs(specs: Record<string, string>, keys: string[]): string | null {
    for (const k of keys) {
        if (specs[k]) return specs[k];
    }
    return null;
}

function extractImageUrlsFromProduct(product: any): string[] {
    const urls: string[] = [];
    const info = product.imageInfo || {};
    if (info.thumbnailUrl) urls.push(info.thumbnailUrl);
    if (info.allImages) {
        (info.allImages as any[]).forEach((img: any) => {
            if (img.url) urls.push(img.url);
        });
    }
    return urls;
}

function extractItemIdFromUrl(url: string): string | null {
    const m = url.match(/\/(\d{6,})(?:\?|$|\/)/);
    return m ? m[1] : null;
}

/** Count non-empty top-level fields for Phase 2 quality verification. */
export function countPopulatedDetailFields(record: ProductDetailsRecord): number {
    return Object.entries(record).filter(([_, v]) => {
        if (v === null || v === undefined) return false;
        if (Array.isArray(v) && v.length === 0) return false;
        if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) return false;
        return true;
    }).length;
}
