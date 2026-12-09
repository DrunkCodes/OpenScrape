import type { CheerioAPI } from 'cheerio';
import type { ActorInput, DatasetRecord, ScrapeByUrlRecord, WalmartCountryCode } from '../types.js';
import { detectWalmartPageType, detectWalmartPageTypeFromHtml, type WalmartPageType } from '../utils/listingUrls.js';
import { extractItemIdFromUrl } from '../utils/parsing.js';
import { parseProductDetailsPage } from './productDetails.js';
import { parseSearchResults } from './productSearch.js';
import { parseCategoryBrowse } from './categoryBrowse.js';
import { parseDealsPage } from './deals.js';
import { parseBestSellersPage } from './bestSellers.js';
import { parseProductReviewsPage } from './productReviews.js';
import { nowIso } from '../utils/parsing.js';

export interface UrlScrapeResult {
    pageType: WalmartPageType;
    records: DatasetRecord[];
    scrapeRecord: ScrapeByUrlRecord;
}

export function detectPageType(url: string, html?: string): WalmartPageType {
    const fromUrl = detectWalmartPageType(url);
    if (!html) return fromUrl;
    return detectWalmartPageTypeFromHtml(html, fromUrl);
}

export function parseUrlPage(
    url: string,
    html: string,
    $: CheerioAPI,
    country: WalmartCountryCode,
    input: Pick<ActorInput, 'searchKeywords' | 'reviewsSortBy' | 'dealsType'>,
): UrlScrapeResult {
    const pageType = detectPageType(url, html);
    let records: DatasetRecord[] = [];

    switch (pageType) {
        case 'product': {
            const itemId = extractItemIdFromUrl(url);
            if (itemId) {
                records = [parseProductDetailsPage(html, $, itemId, country, url)];
            }
            break;
        }
        case 'search': {
            const keyword = extractSearchKeyword(url) || input.searchKeywords?.[0] || 'search';
            records = parseSearchResults(html, $, keyword, 1, country);
            break;
        }
        case 'category':
            records = parseCategoryBrowse(html, $, url, 1, country);
            break;
        case 'deals':
            records = parseDealsPage(html, $, url, country, input.dealsType ?? 'all');
            break;
        case 'reviews': {
            const itemId = extractItemIdFromUrl(url) || url.match(/\/reviews\/product\/(\d+)/i)?.[1] || null;
            if (itemId) {
                records = parseProductReviewsPage(html, $, itemId, country, input.reviewsSortBy);
            }
            break;
        }
        default: {
            if (/\/best[-_]?seller|sort=best_seller/i.test(url)) {
                records = parseBestSellersPage(html, $, url, country);
            } else {
                records = parseCategoryBrowse(html, $, url, 1, country);
            }
            break;
        }
    }

    const resolvedType: ScrapeByUrlRecord['detectedPageType'] =
        pageType !== 'unknown'
            ? (pageType as ScrapeByUrlRecord['detectedPageType'])
            : guessTypeFromRecords(records);

    const scrapeRecord: ScrapeByUrlRecord = {
        featureType: 'scrape_by_url',
        country,
        url,
        scrapedAt: nowIso(),
        detectedPageType: resolvedType,
        data: {
            recordCount: records.length,
            records: records as unknown as Record<string, unknown>[],
        },
    };

    return { pageType: resolvedType, records, scrapeRecord };
}

function extractSearchKeyword(url: string): string | null {
    try {
        const q = new URL(url).searchParams.get('q');
        return q?.trim() || null;
    } catch {
        const m = url.match(/[?&]q=([^&]+)/);
        return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : null;
    }
}

function guessTypeFromRecords(records: DatasetRecord[]): ScrapeByUrlRecord['detectedPageType'] {
    const type = records[0]?.featureType;
    if (type === 'product_details') return 'product';
    if (type === 'product_search') return 'search';
    if (type === 'deals') return 'deals';
    if (type === 'product_reviews') return 'reviews';
    if (type === 'category_browse' || type === 'best_sellers') return 'category';
    return 'unknown';
}
