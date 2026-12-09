import type { CheerioAPI } from 'cheerio';
import type { EbayCountryCode, SellerProductsRecord, SellerProfileRecord } from '../types.js';
import { buildEbayUrl, getMarketplace, sellerProfileUrl } from '../config/countries.js';
import { decodeHtmlEntities, nowIso, parsePrice, parseReviewCount, pickText, truncateText } from '../utils/parsing.js';
import { buildSellerProductsUrlAlternates } from '../utils/ebayHelpers.js';
import { hasNextSearchPage, parseSearchResults } from './productSearch.js';
import { SELLER_PROFILE_WAIT_SELECTOR } from '../utils/html.js';

function parseEmbeddedJsonString(html: string, key: string): string | null {
    const match = html.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 'i'));
    if (!match) return null;
    try {
        return JSON.parse(`"${match[1]}"`);
    } catch {
        return match[1].replace(/\\"/g, '"');
    }
}

function parseEmbeddedNumber(html: string, keys: string[]): number | null {
    for (const key of keys) {
        const match = html.match(new RegExp(`"${key}"\\s*:\\s*([\\d.]+)`, 'i'));
        if (match) {
            const value = parseReviewCount(match[1]) ?? parsePrice(match[1]);
            if (value != null) return value;
        }
    }
    return null;
}

function parseMemberSince(html: string, $: CheerioAPI): string | null {
    return (
        parseEmbeddedJsonString(html, 'registrationDate') ??
        parseEmbeddedJsonString(html, 'memberSince') ??
        pickText($, [
            '.str-seller-card__member-since',
            '.str-about-stores__member-since',
            '.ux-seller-section__member-since',
            '[data-testid="member-since"]',
        ]) ??
        html.match(/Member since[^:]*:\s*([^<"\n]+)/i)?.[1]?.trim() ??
        null
    );
}

function parseLocation(html: string, $: CheerioAPI): string | null {
    const candidates = [
        parseEmbeddedJsonString(html, 'location'),
        parseEmbeddedJsonString(html, 'sellerLocation'),
        pickText($, [
            '.str-seller-card__location',
            '.str-about-stores__location',
            '.ux-seller-section__location',
            '[data-testid="seller-location"]',
        ]),
        html.match(/Location[^:]*:\s*([^<"\n]+)/i)?.[1]?.trim() ?? null,
    ];

    for (const candidate of candidates) {
        const value = candidate?.replace(/\s+/g, ' ').trim();
        if (!value || value.startsWith('//') || value.includes('ebay.com')) continue;
        return value;
    }

    return null;
}

function parseStoreUrl(html: string, $: CheerioAPI, seller: string, country: EbayCountryCode): string | null {
    const href =
        $('a.str-seller-card__store-link, a.str-about-stores__store-link, a[href*="/str/"]').first().attr('href') ??
        html.match(/"storeUrl"\s*:\s*"(https?:[^"]+)"/i)?.[1]?.replace(/\\u002F/g, '/') ??
        null;

    if (href) {
        return href.startsWith('http')
            ? href.split('?')[0]
            : buildEbayUrl(href.startsWith('/') ? href : `/${href}`, country);
    }

    const storeName = parseEmbeddedJsonString(html, 'storeName');
    if (storeName) {
        return buildEbayUrl(`/str/${encodeURIComponent(storeName)}`, country);
    }

    return sellerProfileUrl(seller, country);
}

export function parseSellerProfilePage(
    html: string,
    $: CheerioAPI,
    seller: string,
    country: EbayCountryCode,
): Omit<SellerProfileRecord, 'featureType' | 'scrapedAt'> {
    const url = sellerProfileUrl(seller, country);

    const feedbackScore =
        parseEmbeddedNumber(html, ['feedbackScore', 'uniqueFeedbackScore']) ??
        parseReviewCount(
            pickText($, ['.str-seller-card__feedback-score', '.ux-seller-section__seller-rating'])?.match(
                /\(([\d,]+)\)/,
            )?.[1],
        );

    const positiveFeedbackPercent =
        parseEmbeddedNumber(html, ['feedbackPercentage', 'positiveFeedbackPercent']) ??
        parseReviewCount(
            pickText($, ['.str-seller-card__feedback-score', '.ux-seller-section__seller-rating'])?.match(
                /([\d.]+)\s*%/,
            )?.[1],
        );

    const itemsSold =
        parseEmbeddedNumber(html, ['itemsSold', 'totalItemsSold', 'activeListings', 'totalSold']) ??
        parseReviewCount(
            pickText($, ['.str-seller-card__items-sold', '.str-about-stores__items-sold'])?.match(/([\d,]+)/)?.[1],
        ) ??
        parseReviewCount(html.match(/([\d,]+)\s+items?\s+sold/i)?.[1]);

    const storeName =
        pickText($, ['.str-seller-card__store-name', '.str-about-stores__store-name', 'h1', '.ux-seller-section__store-name']) ??
        parseEmbeddedJsonString(html, 'storeName');

    const storeDescriptionRaw =
        pickText($, [
            '.str-about-stores__description',
            '.str-seller-card__description',
            '.ux-seller-section__description',
            '[data-testid="store-description"]',
        ]) ?? parseEmbeddedJsonString(html, 'storeDescription');

    const storeDescription = truncateText(
        storeDescriptionRaw ? decodeHtmlEntities(storeDescriptionRaw) : null,
        2000,
    );

    return {
        country,
        url,
        username: seller,
        feedbackScore,
        positiveFeedbackPercent,
        itemsSold,
        memberSince: truncateText(parseMemberSince(html, $), 100),
        location: truncateText(parseLocation(html, $), 200),
        storeName: truncateText(storeName, 300),
        storeDescription,
        storeUrl: parseStoreUrl(html, $, seller, country),
    };
}

export function withSellerProfileMeta(
    record: Omit<SellerProfileRecord, 'featureType' | 'scrapedAt'>,
): SellerProfileRecord {
    return { ...record, featureType: 'seller_profile', scrapedAt: nowIso() };
}

export function parseSellerProductsPage(
    html: string,
    $: CheerioAPI,
    seller: string,
    country: EbayCountryCode,
    startPosition: number,
): Omit<SellerProductsRecord, 'featureType' | 'scrapedAt'>[] {
    const marketplace = getMarketplace(country);
    const searchResults = parseSearchResults(html, $, country, seller, startPosition);

    return searchResults.map((item) => ({
        country,
        url: item.url,
        sellerUsername: seller,
        itemId: item.itemId,
        title: item.title,
        price: item.price,
        currency: item.currency ?? marketplace.currency,
        condition: item.condition,
        imageUrl: item.imageUrl,
        position: item.position,
    }));
}

export function withSellerProductsMeta(
    records: Omit<SellerProductsRecord, 'featureType' | 'scrapedAt'>[],
): SellerProductsRecord[] {
    const scrapedAt = nowIso();
    return records.map((record) => ({ ...record, featureType: 'seller_products' as const, scrapedAt }));
}

export function hasNextSellerProductsPage(html: string, currentPage: number): boolean {
    return hasNextSearchPage(html, currentPage);
}

export { buildSellerProductsUrlAlternates };
export { SELLER_PROFILE_WAIT_SELECTOR };
