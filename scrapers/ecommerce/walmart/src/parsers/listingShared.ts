import type { CheerioAPI } from 'cheerio';
import type { CategoryBrowseRecord, DealRecord, FulfillmentInfo, SearchProductRecord, BestSellerRecord, WalmartCountryCode } from '../types.js';
import { calcDiscountPercent, nowIso, parsePrice, parseRating, parseReviewCount } from '../utils/parsing.js';

const JUNK_TITLE_RE = /placeholder|3grid|boost|ab test|test module|lorem ipsum/i;

export interface ListingItemFields {
    itemId: string;
    title: string | null;
    brand: string | null;
    price: number | null;
    wasPrice: number | null;
    unitPriceDisplay: string | null;
    rating: number | null;
    reviewCount: number | null;
    badges: string[];
    primaryImageUrl: string | null;
    sellerName: string | null;
    inStock: boolean | null;
    availabilityText: string | null;
    isSponsored: boolean;
    hasVariants: boolean;
    fulfillment?: FulfillmentInfo;
    url: string;
}

export function listingRecordDefaults(country: WalmartCountryCode, url: string) {
    return {
        country,
        url,
        scrapedAt: nowIso(),
        itemId: null,
        title: null,
        brand: null,
        model: null,
        price: null,
        wasPrice: null,
        unitPrice: null,
        unitPriceDisplay: null,
        savingsAmount: null,
        savingsPercent: null,
        currency: country === 'CA' ? 'CAD' : 'USD',
        rating: null,
        reviewCount: null,
        badges: [] as string[],
        primaryImageUrl: null,
        sellerName: null,
        inStock: null,
        availabilityText: null,
    };
}

export function parseNextData(html: string): unknown | null {
    const nextMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!nextMatch) return null;
    try {
        return JSON.parse(nextMatch[1]);
    } catch {
        return null;
    }
}

export function collectListingItemsFromNextData(data: unknown): any[] {
    const items: any[] = [];
    const seen = new Set<string>();

    const addRaw = (raw: unknown) => {
        const product = unwrapListingProduct(raw);
        if (!product) return;
        const itemId = getItemId(product);
        if (!itemId || seen.has(itemId)) return;
        if (!isLikelyProduct(product)) return;
        seen.add(itemId);
        items.push(product);
    };

    const root = data as Record<string, unknown> | null;
    const initialData = (root?.props as any)?.pageProps?.initialData?.data;

    const searchResult = initialData?.searchResult ?? initialData?.search?.searchResult;
    if (searchResult?.itemStacks && Array.isArray(searchResult.itemStacks)) {
        for (const stack of searchResult.itemStacks) {
            const stackMeta = stack?.meta ?? stack;
            const stackSponsored = Boolean(
                stack?.isSponsored ||
                    stackMeta?.isSponsored ||
                    /sponsored|ad_/i.test(String(stack?.stackType ?? stack?.moduleType ?? '')),
            );

            const ingest = (entry: unknown) => {
                const product = unwrapListingProduct(entry);
                if (product && stackSponsored && product.isSponsored == null) {
                    product.isSponsored = true;
                }
                addRaw(entry);
            };

            if (Array.isArray(stack?.items)) {
                for (const entry of stack.items) ingest(entry);
            }
            if (Array.isArray(stack?.itemsV2)) {
                for (const entry of stack.itemsV2) ingest(entry);
            }
        }
    }
    if (Array.isArray(searchResult?.items)) {
        for (const entry of searchResult.items) addRaw(entry);
    }

    const contentLayout = initialData?.contentLayout;
    if (contentLayout?.modules && Array.isArray(contentLayout.modules)) {
        for (const mod of contentLayout.modules) {
            if (Array.isArray(mod?.configs?.products)) {
                for (const entry of mod.configs.products) addRaw(entry);
            }
            if (Array.isArray(mod?.products)) {
                for (const entry of mod.products) addRaw(entry);
            }
        }
    }

    if (items.length === 0) {
        walkForListingProducts(data, 0, addRaw);
    }

    return items;
}

function unwrapListingProduct(raw: unknown): any | null {
    if (!raw || typeof raw !== 'object') return null;
    const node = raw as Record<string, unknown>;
    if (node.product && typeof node.product === 'object') return node.product;
    if (node.item && typeof node.item === 'object') {
        const item = node.item as Record<string, unknown>;
        if (item.product && typeof item.product === 'object') return item.product;
        return item;
    }
    if (node.usItemId || node.id || node.productId) return node;
    return null;
}

function getItemId(product: any): string | null {
    const id = product?.usItemId ?? product?.id ?? product?.productId;
    if (!id) return null;
    const str = String(id).trim();
    return /^\d{5,14}$/.test(str) ? str : null;
}

function isLikelyProduct(product: any): boolean {
    const title = String(product?.name ?? product?.title ?? product?.productName ?? '').trim();
    if (!title || title.length < 3) return false;
    if (JUNK_TITLE_RE.test(title)) return false;
    return Boolean(getItemId(product));
}

function walkForListingProducts(node: unknown, depth: number, addRaw: (raw: unknown) => void): void {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) {
        for (const entry of node) walkForListingProducts(entry, depth + 1, addRaw);
        return;
    }
    if (typeof node !== 'object') return;

    const obj = node as Record<string, unknown>;
    const product = unwrapListingProduct(obj);
    if (product && isLikelyProduct(product)) {
        addRaw(product);
    }

    for (const value of Object.values(obj)) {
        walkForListingProducts(value, depth + 1, addRaw);
    }
}

export function mapListingItem(product: any, country: WalmartCountryCode, _pageHtml?: string): ListingItemFields | null {
    const itemId = getItemId(product);
    if (!itemId) return null;

    const title = String(product?.name ?? product?.title ?? product?.productName ?? '').trim() || null;
    if (!title || JUNK_TITLE_RE.test(title)) return null;

    const priceInfo = product?.priceInfo ?? product?.price ?? {};
    const current = priceInfo?.currentPrice ?? priceInfo ?? {};
    const was = priceInfo?.wasPrice ?? priceInfo?.listPrice ?? null;
    const price = parsePrice(String(current?.price ?? current?.priceString ?? product?.price ?? ''));
    const wasPrice = parsePrice(String(was?.price ?? was?.priceString ?? was ?? ''));

    const unitPriceDisplay =
        priceInfo?.unitPrice?.priceString ??
        priceInfo?.unitPriceString ??
        product?.unitPriceDisplay ??
        null;

    const domain = country === 'CA' ? 'https://www.walmart.ca' : 'https://www.walmart.com';
    const canonicalPath = product?.canonicalUrl ?? product?.productPageUrl ?? `/ip/${itemId}`;
    const url = String(canonicalPath).startsWith('http')
        ? String(canonicalPath)
        : `${domain}${String(canonicalPath).startsWith('/') ? '' : '/'}${canonicalPath}`;

    const badges = extractBadges(product);
    const fulfillment = extractFulfillment(product);
    const availabilityText =
        product?.availabilityStatusV2?.display ??
        product?.availabilityStatus ??
        product?.availability ??
        fulfillment?.pickupEstimate ??
        fulfillment?.deliveryEstimate ??
        null;

    const availabilityRaw = String(product?.availabilityStatusV2?.value ?? product?.availabilityStatus ?? '').toLowerCase();
    const inStock =
        availabilityRaw.includes('in_stock') ||
        availabilityRaw.includes('available') ||
        product?.canAddToCart === true ||
        (availabilityText ? !/out of stock|unavailable/i.test(availabilityText) : null);

    return {
        itemId,
        title,
        brand: product?.brand ?? product?.manufacturerName ?? null,
        price,
        wasPrice,
        unitPriceDisplay: unitPriceDisplay ? String(unitPriceDisplay) : null,
        rating: parseRating(String(product?.averageRating ?? product?.rating ?? '')),
        reviewCount: parseReviewCount(String(product?.numberOfReviews ?? product?.reviewCount ?? '')),
        badges,
        primaryImageUrl:
            product?.imageInfo?.thumbnailUrl ??
            product?.imageInfo?.allImages?.[0]?.url ??
            product?.imageUrl ??
            null,
        sellerName: product?.sellerName ?? product?.sellerDisplayName ?? null,
        inStock,
        availabilityText: availabilityText ? String(availabilityText) : null,
        isSponsored: Boolean(
            product?.isSponsored ||
                product?.sponsored ||
                product?.adType === 'SPONSORED' ||
                /sponsored|ad_product/i.test(String(product?.moduleType ?? product?.type ?? '')),
        ),
        hasVariants: Boolean(product?.hasVariants || (Array.isArray(product?.variants) && product.variants.length > 0)),
        fulfillment,
        url,
    };
}

function extractBadges(product: any): string[] {
    const badges = new Set<string>();

    const push = (value: unknown) => {
        if (!value) return;
        const text = String(value).trim();
        if (text) badges.add(text);
    };

    if (Array.isArray(product?.badges)) {
        for (const badge of product.badges) {
            push(typeof badge === 'string' ? badge : badge?.text ?? badge?.key ?? badge?.name);
        }
    } else if (product?.badges && typeof product.badges === 'object') {
        for (const badge of Object.values(product.badges)) {
            push(typeof badge === 'string' ? badge : (badge as any)?.text ?? (badge as any)?.key ?? (badge as any)?.name);
        }
    }

    if (Array.isArray(product?.flags)) {
        for (const flag of product.flags) push(flag?.text ?? flag?.key ?? flag?.name ?? flag);
    }

    const priceCodes = String(product?.priceInfo?.priceDisplayCodes ?? product?.priceDisplayCodes ?? '');
    if (product?.isRollback || /rollback/i.test(priceCodes)) badges.add('Rollback');
    if (product?.isClearance || /clearance/i.test(priceCodes)) badges.add('Clearance');
    if (product?.isWalmartExclusive || /exclusive/i.test(priceCodes)) badges.add('Walmart Exclusive');
    if (product?.isBestSeller || /best.?seller/i.test(priceCodes)) badges.add('Best Seller');

    return [...badges];
}

function extractFulfillment(product: any): FulfillmentInfo | undefined {
    const textParts: string[] = [];

    const pushLabel = (entry: any) => {
        if (!entry) return;
        if (Array.isArray(entry)) {
            for (const item of entry) pushLabel(item);
            return;
        }
        if (typeof entry === 'string') {
            textParts.push(entry);
            return;
        }
        const label =
            entry?.text ??
            entry?.displayName ??
            entry?.name ??
            entry?.fulfillmentText ??
            entry?.slaText ??
            entry?.message;
        if (label) textParts.push(String(label));
        if (Array.isArray(entry?.members)) {
            for (const member of entry.members) pushLabel(member);
        }
        if (Array.isArray(entry?.fulfillmentBadgeGroups)) {
            for (const group of entry.fulfillmentBadgeGroups) pushLabel(group);
        }
    };

    pushLabel(product?.fulfillmentBadge);
    pushLabel(product?.fulfillmentSummary);
    pushLabel(product?.fulfillmentBadgeGroups);
    pushLabel(product?.fulfillmentOptions);
    pushLabel(product?.fulfillmentBadges);

    const joined = textParts.join(' | ');
    if (!joined) return undefined;

    const badgeText = joined;
    return {
        pickupAvailable: /pickup|collect/i.test(badgeText),
        pickupToday: /pickup today|today/i.test(badgeText),
        pickupEstimate: /pickup/i.test(badgeText) ? badgeText : null,
        deliveryAvailable: /delivery|arrives|shipping/i.test(badgeText),
        deliveryEstimate: /delivery|arrives/i.test(badgeText) ? badgeText : null,
        shippingSpeed: product?.shippingOption?.shipMethod ?? null,
        freeShipping: /free shipping|free delivery/i.test(badgeText),
        isWalmartPlus: /walmart\+|w\+/i.test(badgeText),
    };
}

export function extractListingItemsFromDom($: CheerioAPI, country: WalmartCountryCode): ListingItemFields[] {
    const results: ListingItemFields[] = [];
    const seen = new Set<string>();
    const domain = country === 'CA' ? 'https://www.walmart.ca' : 'https://www.walmart.com';

    const cardSelectors = [
        '[data-automation-id="search-result"]',
        '[data-automation-id="product-tile"]',
        '[data-testid="list-view"] [data-item-id]',
        '[data-item-id]',
        '.search-result-gridview-item',
        '[role="group"][data-item-id]',
    ].join(', ');

    $(cardSelectors).each((_, el) => {
        const $el = $(el);
        const dataItemId = $el.attr('data-item-id');
        const link = $el.find('a[href*="/ip/"]').first();
        const href = link.attr('href') || '';
        const idMatch = dataItemId?.match(/^\d{5,14}$/) || href.match(/\/ip\/(?:[^/]+\/)?(\d{5,14})/);
        if (!idMatch) return;

        const itemId = idMatch[1] ?? idMatch[0];
        if (!itemId || seen.has(itemId)) return;
        seen.add(itemId);

        const title =
            $el.find('[data-automation-id="product-title"], [data-automation-id="product-name"]').first().text().replace(/\s+/g, ' ').trim() ||
            link.attr('aria-label')?.trim() ||
            link.text().replace(/\s+/g, ' ').trim() ||
            null;
        if (!title || JUNK_TITLE_RE.test(title)) return;

        const priceText =
            $el.find('[data-automation-id="product-price"] [aria-hidden="true"]').first().text() ||
            $el.find('[data-automation-id="product-price"]').first().text() ||
            $el.find('[itemprop="price"]').first().text() ||
            $el.find('.price').first().text();

        const fulfillmentText = $el.find('[data-automation-id="fulfillment-badge"], [data-automation-id="fulfillment"]').first().text().trim();

        results.push({
            itemId,
            title,
            brand: null,
            price: parsePrice(priceText),
            wasPrice: null,
            unitPriceDisplay: null,
            rating: parseRating($el.find('[data-automation-id="product-rating"]').first().text()),
            reviewCount: parseReviewCount($el.find('[data-automation-id="product-review-count"]').first().text()),
            badges: [],
            primaryImageUrl: $el.find('img').first().attr('src') || $el.find('img').first().attr('data-src') || null,
            sellerName: null,
            inStock: null,
            availabilityText: fulfillmentText || null,
            isSponsored: /sponsored/i.test($el.text()),
            hasVariants: false,
            fulfillment: fulfillmentText ? extractFulfillment({ fulfillmentBadge: fulfillmentText }) : undefined,
            url: href.startsWith('http') ? href : `${domain}${href.startsWith('/') ? href : `/${href}`}`,
        });
    });

    return results;
}

export function buildSearchProductRecord(
    fields: ListingItemFields,
    country: WalmartCountryCode,
    keyword: string,
    page: number,
    position: number,
): SearchProductRecord {
    const savingsAmount =
        fields.price != null && fields.wasPrice != null && fields.wasPrice > fields.price
            ? Math.round((fields.wasPrice - fields.price) * 100) / 100
            : null;

    return {
        ...listingRecordDefaults(country, fields.url),
        featureType: 'product_search',
        url: fields.url,
        scrapedAt: nowIso(),
        itemId: fields.itemId,
        title: fields.title,
        brand: fields.brand,
        price: fields.price,
        wasPrice: fields.wasPrice,
        unitPriceDisplay: fields.unitPriceDisplay,
        savingsAmount,
        savingsPercent:
            fields.price != null && fields.wasPrice != null
                ? calcDiscountPercent(fields.price, fields.wasPrice)
                : null,
        rating: fields.rating,
        reviewCount: fields.reviewCount,
        badges: fields.badges,
        primaryImageUrl: fields.primaryImageUrl,
        sellerName: fields.sellerName,
        inStock: fields.inStock,
        availabilityText: fields.availabilityText,
        isSponsored: fields.isSponsored,
        hasVariants: fields.hasVariants,
        fulfillment: fields.fulfillment,
        keyword,
        page,
        position,
    };
}

export function buildCategoryBrowseRecord(
    fields: ListingItemFields,
    country: WalmartCountryCode,
    categoryUrl: string,
    position: number,
): CategoryBrowseRecord {
    const savingsAmount =
        fields.price != null && fields.wasPrice != null && fields.wasPrice > fields.price
            ? Math.round((fields.wasPrice - fields.price) * 100) / 100
            : null;

    return {
        ...listingRecordDefaults(country, fields.url),
        featureType: 'category_browse',
        url: fields.url,
        scrapedAt: nowIso(),
        itemId: fields.itemId,
        title: fields.title,
        brand: fields.brand,
        price: fields.price,
        wasPrice: fields.wasPrice,
        unitPriceDisplay: fields.unitPriceDisplay,
        savingsAmount,
        savingsPercent:
            fields.price != null && fields.wasPrice != null
                ? calcDiscountPercent(fields.price, fields.wasPrice)
                : null,
        rating: fields.rating,
        reviewCount: fields.reviewCount,
        badges: fields.badges,
        primaryImageUrl: fields.primaryImageUrl,
        sellerName: fields.sellerName,
        inStock: fields.inStock,
        availabilityText: fields.availabilityText,
        isSponsored: fields.isSponsored,
        fulfillment: fields.fulfillment,
        categoryUrl,
        position,
    };
}

export function buildDealRecord(
    fields: ListingItemFields,
    country: WalmartCountryCode,
    _dealUrl: string,
    _position: number,
    dealType: string,
): DealRecord {
    const savingsAmount =
        fields.price != null && fields.wasPrice != null && fields.wasPrice > fields.price
            ? Math.round((fields.wasPrice - fields.price) * 100) / 100
            : null;
    const discountPercent =
        fields.price != null && fields.wasPrice != null
            ? calcDiscountPercent(fields.price, fields.wasPrice)
            : null;
    const dealBadge = fields.badges.find((b) => /rollback|clearance|deal|flash|special/i.test(b)) ?? fields.badges[0] ?? null;

    return {
        ...listingRecordDefaults(country, fields.url),
        featureType: 'deals',
        url: fields.url,
        scrapedAt: nowIso(),
        itemId: fields.itemId,
        title: fields.title,
        brand: fields.brand,
        price: fields.price,
        wasPrice: fields.wasPrice,
        unitPriceDisplay: fields.unitPriceDisplay,
        savingsAmount,
        savingsPercent: discountPercent,
        rating: fields.rating,
        reviewCount: fields.reviewCount,
        badges: fields.badges,
        isRollback: fields.badges.some((b) => /rollback/i.test(b)) || dealType === 'rollbacks',
        isClearance: fields.badges.some((b) => /clearance/i.test(b)) || dealType === 'clearance',
        primaryImageUrl: fields.primaryImageUrl,
        sellerName: fields.sellerName,
        inStock: fields.inStock,
        availabilityText: fields.availabilityText,
        isSponsored: fields.isSponsored,
        fulfillment: fields.fulfillment,
        dealType,
        dealBadge,
        discountPercent,
    };
}

export function buildBestSellerRecord(
    fields: ListingItemFields,
    country: WalmartCountryCode,
    categoryUrl: string,
    rank: number,
): BestSellerRecord {
    const savingsAmount =
        fields.price != null && fields.wasPrice != null && fields.wasPrice > fields.price
            ? Math.round((fields.wasPrice - fields.price) * 100) / 100
            : null;

    return {
        ...listingRecordDefaults(country, fields.url),
        featureType: 'best_sellers',
        url: fields.url,
        scrapedAt: nowIso(),
        itemId: fields.itemId,
        title: fields.title,
        brand: fields.brand,
        price: fields.price,
        wasPrice: fields.wasPrice,
        unitPriceDisplay: fields.unitPriceDisplay,
        savingsAmount,
        savingsPercent:
            fields.price != null && fields.wasPrice != null
                ? calcDiscountPercent(fields.price, fields.wasPrice)
                : null,
        rating: fields.rating,
        reviewCount: fields.reviewCount,
        badges: fields.badges,
        isBestSeller: true,
        primaryImageUrl: fields.primaryImageUrl,
        sellerName: fields.sellerName,
        inStock: fields.inStock,
        availabilityText: fields.availabilityText,
        isSponsored: fields.isSponsored,
        fulfillment: fields.fulfillment,
        rank,
        category: categoryUrl,
    };
}

export function parseListingPage(
    html: string,
    $: CheerioAPI,
    country: WalmartCountryCode,
): ListingItemFields[] {
    const seen = new Set<string>();
    const merged: ListingItemFields[] = [];

    const add = (fields: ListingItemFields | null) => {
        if (!fields || seen.has(fields.itemId)) return;
        seen.add(fields.itemId);
        merged.push(fields);
    };

    const nextData = parseNextData(html);
    if (nextData) {
        for (const product of collectListingItemsFromNextData(nextData)) {
            add(mapListingItem(product, country, html));
        }
    }

    if (merged.length < 8) {
        for (const fields of extractListingItemsFromDom($, country)) {
            add(fields);
        }
    }

    if (merged.length < 3) {
        for (const fields of extractListingItemsFromHtmlRegex(html, country)) {
            add(fields);
        }
    }

    return merged;
}

/** Last-resort: pull usItemId + title snippets from raw HTML when structured parse fails. */
function extractListingItemsFromHtmlRegex(html: string, country: WalmartCountryCode): ListingItemFields[] {
    const results: ListingItemFields[] = [];
    const seen = new Set<string>();
    const domain = country === 'CA' ? 'https://www.walmart.ca' : 'https://www.walmart.com';

    const blockRegex = /"usItemId"\s*:\s*"(\d{5,14})"[\s\S]{0,2500}?"name"\s*:\s*"([^"\\]{8,200})"/g;
    let match: RegExpExecArray | null;
    while ((match = blockRegex.exec(html)) !== null && results.length < 40) {
        const itemId = match[1];
        if (seen.has(itemId)) continue;
        seen.add(itemId);

        const title = match[2].replace(/\\u0026/g, '&').replace(/\\"/g, '"').trim();
        if (!title || JUNK_TITLE_RE.test(title)) continue;

        results.push({
            itemId,
            title,
            brand: null,
            price: null,
            wasPrice: null,
            unitPriceDisplay: null,
            rating: null,
            reviewCount: null,
            badges: [],
            primaryImageUrl: null,
            sellerName: null,
            inStock: null,
            availabilityText: null,
            isSponsored: false,
            hasVariants: false,
            url: `${domain}/ip/${itemId}`,
        });
    }

    return results;
}