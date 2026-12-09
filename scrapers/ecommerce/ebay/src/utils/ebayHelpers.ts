import type { EbayCountryCode, ScrapedProductPartial } from '../types.js';
import { buildEbayUrl, categoryUrl, sellerListingsUrl, sellerProfileUrl } from '../config/countries.js';
import {
    availabilityToInStock,
    extractJsonLdProducts,
    getMetaContent,
    parsePrice,
    parseRating,
    parseReviewCount,
} from './parsing.js';

/** eBay bot/challenge page titles and body markers (Akamai splash UI). */
export function isEbayBlocked(html: string, pageTitle: string): boolean {
    const title = pageTitle.toLowerCase().trim();
    const lower = html.toLowerCase();

    const hasProductSignals =
        lower.includes('application/ld+json') ||
        lower.includes('x-item-title') ||
        lower.includes('og:title') ||
        lower.includes('s-item') ||
        lower.includes('srp-results') ||
        /\/itm\/\d+/.test(lower);

    if (hasProductSignals && title.includes('| ebay')) return false;

    const titleSignals = [
        'error page',
        '403 forbidden',
        'access denied',
        'pardon our interruption',
        'security measure',
        'please verify yourself',
        'verify yourself to continue',
        'robot check',
    ];

    if (titleSignals.some((s) => title.includes(s))) return true;

    const bodySignals = [
        'pardon our interruption',
        'checking your browser before you access ebay',
        'something went wrong on our end',
        'splashui/challenge',
        'challenge-container',
        '/pages/invalid/',
        'please verify yourself to continue',
        'just a moment',
        'cf-chl',
    ];

    if (bodySignals.some((s) => lower.includes(s))) return true;

    if (html.length < 8_000 && !hasProductSignals && title.includes('ebay')) return true;

    return false;
}

/** Exponential backoff with jitter for eBay retries (ms). */
export function ebayRetryDelayMs(retryCount: number): number {
    const base = 1_500 * 2 ** Math.min(retryCount, 5);
    return base + Math.floor(Math.random() * 1_500);
}

/** Higher retry budget for page types that Akamai blocks more aggressively. */
export function ebayMaxRetriesForUrl(url: string): number {
    try {
        const parsed = new URL(url);
        if (parsed.pathname.includes('/sch/') && (parsed.searchParams.has('_ssn') || parsed.searchParams.has('_sacat'))) {
            return 8;
        }
        if (parsed.pathname.includes('/usr/')) return 8;
        if (parsed.pathname.includes('/p/')) return 7;
        if (parsed.pathname.includes('/b/')) return 7;
    } catch {
        // ignore malformed URLs
    }
    return 5;
}

/** Intermediate warm-up URLs to visit after homepage and before the target page. */
export function resolveEbayWarmPath(url: string, country: EbayCountryCode = 'US'): string[] {
    try {
        const parsed = new URL(url);
        if (parsed.pathname.includes('/sch/') && parsed.searchParams.has('_ssn')) {
            const seller = parsed.searchParams.get('_ssn')?.trim();
            if (seller) return [sellerProfileUrl(seller, country)];
        }
        if (parsed.pathname.includes('/sch/') && parsed.searchParams.has('_sacat')) {
            const categoryId = parsed.searchParams.get('_sacat')?.trim();
            if (categoryId) return [categoryUrl(categoryId, country)];
        }
    } catch {
        // ignore malformed URLs
    }
    return [];
}

/** Alternate seller listing URLs when the primary `_ssn` search URL is blocked. */
export function buildSellerProductsUrlAlternates(
    username: string,
    country: EbayCountryCode = 'US',
    page = 1,
): string[] {
    const encoded = encodeURIComponent(username);
    const params = new URLSearchParams();
    params.set('_ssn', username);
    if (page > 1) params.set('_pgn', String(page));

    const pageParam = page > 1 ? `?_pgn=${page}` : '';
    const pageParamAmp = page > 1 ? `&_pgn=${page}` : '';

    return [
        buildEbayUrl(`/sch/i.html?${params.toString()}`, country),
        buildEbayUrl(`/sch/${encoded}/m.html${pageParam}`, country),
        buildEbayUrl(`/usr/${encoded}?_tab=shop&rt=nc${pageParamAmp}`, country),
        sellerListingsUrl(username, country, page),
    ];
}

function pickBestJsonLdProduct(html: string) {
    const products = extractJsonLdProducts(html);
    return (
        products.find((p) => p.name && p.offers) ??
        products.find((p) => p.name) ??
        products.find((p) => p.offers) ??
        products[0]
    );
}

/** Parse inline eBay bootstrap / module state when JSON-LD is incomplete. */
export function extractEbayEmbeddedData(html: string): Partial<ScrapedProductPartial> {
    const partial: Partial<ScrapedProductPartial> = {};

    const titleMatch =
        html.match(/"itemTitle"\s*:\s*"((?:\\.|[^"\\])*)"/) ??
        html.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"\s*,\s*"itemId"/);
    if (titleMatch) {
        try {
            partial.title = JSON.parse(`"${titleMatch[1]}"`);
        } catch {
            partial.title = titleMatch[1].replace(/\\"/g, '"');
        }
    }

    const priceMatch =
        html.match(/"displayPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/) ??
        html.match(/"binPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/) ??
        html.match(/"currentPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/) ??
        html.match(/"price"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/) ??
        html.match(/"convertedFromValue"\s*:\s*([\d.]+)/);

    if (priceMatch) partial.currentPrice = parsePrice(priceMatch[1]);

    const sellerMatch =
        html.match(/"sellerUserName"\s*:\s*"([^"]+)"/) ??
        html.match(/"sellerName"\s*:\s*"([^"]+)"/) ??
        html.match(/"username"\s*:\s*"([^"]+)"[^}]*"feedbackScore"/);

    if (sellerMatch) partial.seller = sellerMatch[1];

    const itemIdMatch = html.match(/"itemId"\s*:\s*"(\d+)"/) ?? html.match(/"legacyItemId"\s*:\s*"(\d+)"/);
    if (itemIdMatch) partial.productId = itemIdMatch[1];

    const oosMatch = html.match(/"outOfStock"\s*:\s*(true)/i);
    if (oosMatch) partial.inStock = false;

    return partial;
}

export function parseEbayRich(html: string): Partial<ScrapedProductPartial> {
    const ld = pickBestJsonLdProduct(html);
    const embedded = extractEbayEmbeddedData(html);
    const offers = ld?.offers ? (Array.isArray(ld.offers) ? ld.offers[0] : ld.offers) : undefined;

    const title =
        ld?.name ??
        embedded.title ??
        getMetaContent(html, 'og:title')?.replace(/\s*\|\s*eBay\s*$/i, '').trim() ??
        null;

    const currentPrice =
        parsePrice(String(offers?.price ?? offers?.lowPrice ?? '')) ??
        embedded.currentPrice ??
        parsePrice(getMetaContent(html, 'og:price:amount')) ??
        parsePrice(getMetaContent(html, 'product:price:amount'));

    const itemMatch = html.match(/\/itm\/(\d+)/i);

    const imageUrl =
        (typeof ld?.image === 'string' ? ld.image : Array.isArray(ld?.image) ? ld.image[0] : null) ??
        getMetaContent(html, 'og:image');

    const condition = offers?.itemCondition?.replace(/https?:\/\/schema.org\//i, '') ?? null;

    const ratingMatch = html.match(/"averageStarRating"\s*:\s*([\d.]+)/i);
    const reviewMatch = html.match(/"reviewCount"\s*:\s*(\d+)/i);

    const availabilityStock = availabilityToInStock(offers?.availability);
    let inStock = availabilityStock ?? embedded.inStock;
    if (inStock == null && currentPrice != null) {
        inStock = !html.toLowerCase().includes('out of stock');
    }

    return {
        title,
        currentPrice,
        currency: offers?.priceCurrency ?? getMetaContent(html, 'og:price:currency') ?? 'USD',
        inStock,
        productId: itemMatch?.[1] ?? embedded.productId ?? ld?.sku ?? null,
        seller: offers?.seller?.name ?? embedded.seller ?? null,
        imageUrl,
        imageUrls: imageUrl ? [imageUrl] : [],
        condition,
        rating: parseRating(ratingMatch?.[1]),
        reviewCount: parseReviewCount(reviewMatch?.[1]),
        description: ld?.description?.slice(0, 500) ?? getMetaContent(html, 'og:description'),
    };
}

export function ebayStickyProxyOnRetry(): boolean {
    return process.env.EBAY_STICKY_PROXY !== '0' && process.env.EBAY_STICKY_PROXY !== 'false';
}
