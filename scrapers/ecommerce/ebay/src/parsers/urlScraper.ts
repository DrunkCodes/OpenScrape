import type { CheerioAPI } from 'cheerio';
import type { EbayCountryCode, UrlScrapeRecord } from '../types.js';
import { detectCountryFromUrl } from '../config/countries.js';
import { extractItemIdFromUrl, getMetaContent, nowIso, parsePrice } from '../utils/parsing.js';
import { parseProductDetailsPage } from './productDetails.js';
import { parseSearchResults } from './productSearch.js';
import { parseDealsPage } from './deals.js';
import { extractCategoryIdFromUrl, parseCategoryBrowseResults } from './categoryBrowse.js';
import { parseSellerFeedbackPage } from './sellerFeedback.js';

export type ScrapeExtractType =
    | 'auto'
    | 'listing'
    | 'search'
    | 'deals'
    | 'category'
    | 'seller'
    | 'feedback';

export type DetectedPageType =
    | 'product_detail'
    | 'search_results'
    | 'deals'
    | 'category_browse'
    | 'seller_profile'
    | 'seller_feedback'
    | 'generic';

const EXTRACT_TYPE_MAP: Record<Exclude<ScrapeExtractType, 'auto'>, DetectedPageType> = {
    listing: 'product_detail',
    search: 'search_results',
    deals: 'deals',
    category: 'category_browse',
    seller: 'seller_profile',
    feedback: 'seller_feedback',
};

export function detectPageType(url: string, html: string): DetectedPageType {
    const lower = url.toLowerCase();

    if (lower.includes('/itm/')) return 'product_detail';
    if (lower.includes('/sch/') || lower.includes('_nkw=')) return 'search_results';
    if (lower.includes('/deals')) return 'deals';
    if (lower.includes('/fdbk/feedback_profile')) return 'seller_feedback';
    if (lower.includes('/usr/')) return 'seller_profile';
    if (lower.includes('/b/') || lower.includes('_sacat=')) return 'category_browse';

    if (html.includes('srp-results') || html.includes('s-item')) return 'search_results';
    if (html.includes('x-item-title') || html.includes('application/ld+json')) return 'product_detail';
    if (html.includes('fdbk-container') || html.includes('feedback-cards')) return 'seller_feedback';
    if (html.includes('str-seller-card') || html.includes('str-about-stores')) return 'seller_profile';
    if (lower.includes('deals') || html.includes('ebayui-dne-item-card')) return 'deals';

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

export function buildScrapePageUrl(sourceUrl: string, pageType: DetectedPageType, page: number): string {
    if (page <= 1) return sourceUrl;

    try {
        const url = new URL(sourceUrl);
        switch (pageType) {
            case 'search_results':
            case 'category_browse':
                url.searchParams.set('_pgn', String(page));
                break;
            case 'seller_feedback':
                url.searchParams.set('page_id', String(page));
                break;
            default:
                url.searchParams.set('page', String(page));
        }
        return url.toString();
    } catch {
        return sourceUrl;
    }
}

export function hasNextScrapePage(html: string, pageType: DetectedPageType, currentPage: number): boolean {
    switch (pageType) {
        case 'search_results':
        case 'category_browse':
            return new RegExp(`[?&]_pgn=${currentPage + 1}(?:&|$)`, 'i').test(html);
        case 'seller_feedback':
            return new RegExp(`[?&]page_id=${currentPage + 1}(?:&|$)`, 'i').test(html);
        default:
            return /aria-label=["']Go to next page["']/i.test(html);
    }
}

function extractSellerFromFeedbackUrl(url: string): string | null {
    const match = url.match(/\/fdbk\/feedback_profile\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]) : null;
}

function extractSellerFromProfileUrl(url: string): string | null {
    const match = url.match(/\/usr\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]) : null;
}

export function parseUrlPage(
    url: string,
    html: string,
    $: CheerioAPI,
    countryOverride?: EbayCountryCode,
    extractType: ScrapeExtractType = 'auto',
): UrlScrapeRecord {
    const country = countryOverride ?? detectCountryFromUrl(url) ?? 'US';
    const pageType = resolvePageType(url, html, extractType);
    const itemId = extractItemIdFromUrl(url);
    const scrapedAt = nowIso();

    const base: UrlScrapeRecord = {
        featureType: 'scrape_by_url',
        country,
        scrapedAt,
        url,
        pageType,
        itemId,
        title: getMetaContent(html, 'og:title')?.replace(/\s*\|\s*eBay\s*$/i, '').trim() ?? null,
        price: parsePrice(getMetaContent(html, 'og:price:amount')),
        currency: getMetaContent(html, 'og:price:currency'),
        data: { detectedPageType: pageType },
    };

    switch (pageType) {
        case 'product_detail': {
            if (itemId) {
                const details = parseProductDetailsPage(html, $, itemId, country);
                return {
                    ...base,
                    itemId,
                    title: details.title,
                    price: details.price,
                    currency: details.currency,
                    data: { detectedPageType: pageType, details },
                };
            }
            break;
        }
        case 'search_results': {
            const results = parseSearchResults(html, $, country, url, 0);
            return { ...base, data: { detectedPageType: pageType, results } };
        }
        case 'category_browse': {
            const categoryId = extractCategoryIdFromUrl(url) ?? 'unknown';
            let query = '';
            try {
                query = new URL(url).searchParams.get('_nkw') ?? '';
            } catch {
                query = '';
            }
            const results = parseCategoryBrowseResults(html, $, country, categoryId, query, 0);
            return { ...base, data: { detectedPageType: pageType, categoryId, results } };
        }
        case 'deals': {
            const deals = parseDealsPage(html, $, country, url);
            return { ...base, data: { detectedPageType: pageType, deals } };
        }
        case 'seller_feedback': {
            const seller = extractSellerFromFeedbackUrl(url) ?? 'unknown';
            const feedback = parseSellerFeedbackPage(html, $, seller, country, url);
            return { ...base, data: { detectedPageType: pageType, seller, feedback } };
        }
        case 'seller_profile': {
            const seller = extractSellerFromProfileUrl(url) ?? 'unknown';
            return {
                ...base,
                data: { detectedPageType: pageType, seller },
            };
        }
        default:
            return {
                ...base,
                data: {
                    detectedPageType: pageType,
                    meta: {
                        title: base.title,
                        itemId,
                    },
                },
            };
    }

    return base;
}
