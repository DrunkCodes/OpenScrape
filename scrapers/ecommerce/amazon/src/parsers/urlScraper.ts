import type { CheerioAPI } from 'cheerio';
import type { AmazonCountryCode, UrlScrapeRecord } from '../types.js';
import { detectCountryFromUrl } from '../config/countries.js';
import { extractAsinFromUrl, getMetaContent, nowIso, parsePrice, parseRating, parseReviewCount } from '../utils/parsing.js';
import { parseProductDetailsPage } from './productDetails.js';
import { parseSearchResults } from './productSearch.js';
import { parseBestSellersPage } from './bestSellers.js';
import { parseDealsPage } from './deals.js';
import { parseReviewsPage } from './productReviews.js';
import { parseOffersPage } from './productOffers.js';

export type ScrapeExtractType =
    | 'auto'
    | 'search'
    | 'product'
    | 'offers'
    | 'reviews'
    | 'deals'
    | 'bestsellers';

export type DetectedPageType =
    | 'search_results'
    | 'product_detail'
    | 'reviews'
    | 'offers'
    | 'best_sellers'
    | 'deals'
    | 'seller'
    | 'generic';

const EXTRACT_TYPE_MAP: Record<Exclude<ScrapeExtractType, 'auto'>, DetectedPageType> = {
    search: 'search_results',
    product: 'product_detail',
    offers: 'offers',
    reviews: 'reviews',
    deals: 'deals',
    bestsellers: 'best_sellers',
};

export function detectPageType(url: string, html: string): DetectedPageType {
    const lower = url.toLowerCase();
    if (lower.includes('/s?') || lower.includes('/s/')) return 'search_results';
    if (lower.includes('/dp/') || lower.includes('/gp/product/')) {
        if (lower.includes('aod=1') || lower.includes('/gp/offer-listing/')) return 'offers';
        return 'product_detail';
    }
    if (lower.includes('/product-reviews/')) return 'reviews';
    if (lower.includes('/gp/offer-listing/')) return 'offers';
    if (lower.includes('/bestsellers') || lower.includes('/zgbs')) return 'best_sellers';
    if (lower.includes('/gp/goldbox') || lower.includes('/deals')) return 'deals';
    if (lower.includes('/stores/') || lower.includes('/seller/')) return 'seller';
    if (html.includes('data-component-type="s-search-result"')) return 'search_results';
    if (html.includes('id="aod-offer-list"') || html.includes('id="aod-offer"')) return 'offers';
    if (html.includes('id="productTitle"')) return 'product_detail';
    if (html.includes('data-hook="review"')) return 'reviews';
    return 'generic';
}

export function resolvePageType(
    url: string,
    html: string,
    extractType: ScrapeExtractType = 'auto',
): DetectedPageType {
    if (extractType !== 'auto') return EXTRACT_TYPE_MAP[extractType];
    return detectPageType(url, html);
}

export function buildScrapePageUrl(
    sourceUrl: string,
    extractType: ScrapeExtractType,
    page: number,
    offset = 0,
): string {
    if (page <= 1 && offset <= 0) return sourceUrl;

    try {
        const url = new URL(sourceUrl);
        const pageType = extractType === 'auto' ? detectPageType(sourceUrl, '') : EXTRACT_TYPE_MAP[extractType];

        switch (pageType) {
            case 'search_results':
                url.searchParams.set('page', String(page));
                break;
            case 'reviews':
                url.searchParams.set('pageNumber', String(page));
                break;
            case 'best_sellers':
                url.searchParams.set('pg', String(page));
                break;
            case 'deals':
                url.searchParams.set('offset', String(offset > 0 ? offset : (page - 1) * 30));
                break;
            default:
                url.searchParams.set('page', String(page));
        }

        return url.toString();
    } catch {
        return sourceUrl;
    }
}

export function hasNextScrapePage(
    html: string,
    pageType: DetectedPageType,
    currentPage: number,
    currentOffset: number,
): boolean {
    switch (pageType) {
        case 'search_results':
            return new RegExp(`page=${currentPage + 1}`, 'i').test(html) || /li class="a-last"[^>]*>\s*<a/i.test(html);
        case 'reviews':
            return new RegExp(`pageNumber=${currentPage + 1}`, 'i').test(html);
        case 'best_sellers':
            return new RegExp(`pg=${currentPage + 1}`, 'i').test(html);
        case 'deals':
            return new RegExp(`offset=${currentOffset + 30}`, 'i').test(html);
        default:
            return false;
    }
}

export function parseUrlPage(
    url: string,
    html: string,
    $: CheerioAPI,
    countryOverride?: AmazonCountryCode,
    extractType: ScrapeExtractType = 'auto',
): UrlScrapeRecord {
    const country = countryOverride ?? detectCountryFromUrl(url) ?? 'US';
    const pageType = resolvePageType(url, html, extractType);
    const asin = extractAsinFromUrl(url);
    const scrapedAt = nowIso();

    const base: UrlScrapeRecord = {
        featureType: 'scrape_by_url',
        country,
        scrapedAt,
        url,
        pageType,
        asin,
        title: getMetaContent(html, 'og:title'),
        price: parsePrice(getMetaContent(html, 'og:price:amount') ?? $('.a-price span.a-offscreen').first().text()),
        currency: getMetaContent(html, 'og:price:currency'),
        data: { detectedPageType: pageType },
    };

    switch (pageType) {
        case 'product_detail': {
            if (asin) {
                const details = parseProductDetailsPage(html, $, asin, country);
                return {
                    ...base,
                    title: details.title,
                    price: details.price,
                    currency: details.currency,
                    data: { detectedPageType: pageType, details },
                };
            }
            break;
        }
        case 'search_results': {
            const items = parseSearchResults(html, $, country, url, 0);
            return { ...base, data: { detectedPageType: pageType, results: items } };
        }
        case 'reviews': {
            if (asin) {
                const reviews = parseReviewsPage(html, $, asin, country, url);
                return { ...base, data: { detectedPageType: pageType, reviews } };
            }
            break;
        }
        case 'offers': {
            if (asin) {
                const offers = parseOffersPage(html, $, asin, country);
                return { ...base, data: { detectedPageType: pageType, offers } };
            }
            break;
        }
        case 'best_sellers': {
            const items = parseBestSellersPage(html, $, country, url, 'unknown', 'BEST_SELLERS', 0);
            return { ...base, data: { detectedPageType: pageType, bestSellers: items } };
        }
        case 'deals': {
            const deals = parseDealsPage(html, $, country, url);
            return { ...base, data: { detectedPageType: pageType, deals } };
        }
        case 'seller': {
            return {
                ...base,
                data: {
                    detectedPageType: pageType,
                    seller: {
                        name: $('.seller-name, #seller-name, h1').first().text().trim() || null,
                        rating: parseRating($('.seller-rating .a-icon-alt').first().text()),
                    },
                },
            };
        }
        default: {
            return {
                ...base,
                data: {
                    detectedPageType: pageType,
                    meta: {
                        title: base.title,
                        rating: parseRating($('.a-icon-alt').first().text()),
                        reviewCount: parseReviewCount($('#acrCustomerReviewText').text()),
                    },
                },
            };
        }
    }

    return base;
}
