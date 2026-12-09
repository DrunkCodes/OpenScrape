import type { CheerioAPI } from 'cheerio';
import type { AmazonCountryCode, ProductDetailsRecord } from '../types.js';
import { getMarketplace, productUrl } from '../config/countries.js';
import {
    calcDiscountPercent,
    getMetaContent,
    nowIso,
    parsePrice,
    parseRating,
    parseReviewCount,
    truncateText,
} from '../utils/parsing.js';

function extractAmazonImages(html: string): string[] {
    const images = new Set<string>();
    const og = getMetaContent(html, 'og:image');
    if (og) images.add(og);

    const oldHires = html.match(/data-old-hires="([^"]+)"/i)?.[1];
    if (oldHires) images.add(oldHires);

    const dynamicAttr = html.match(/data-a-dynamic-image="(\{[^"]+\})"/i)?.[1];
    if (dynamicAttr) {
        try {
            const json = dynamicAttr.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
            const parsed = JSON.parse(json) as Record<string, unknown>;
            for (const key of Object.keys(parsed)) images.add(key);
        } catch {
            // ignore
        }
    }

    for (const match of html.matchAll(/https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9+._-]+\._AC_[A-Z0-9_]+_\.jpg/gi)) {
        images.add(match[0]);
    }

    return [...images].slice(0, 20);
}

function cheerioPick($: CheerioAPI, selectors: string[]): string | null {
    for (const selector of selectors) {
        const text = $(selector).first().text().replace(/\s+/g, ' ').trim();
        if (text) return text;
    }
    return null;
}

export function parseProductDetailsPage(
    html: string,
    $: CheerioAPI,
    asin: string,
    country: AmazonCountryCode,
): ProductDetailsRecord {
    const marketplace = getMarketplace(country);

    const title =
        cheerioPick($, ['#productTitle', 'h1#title span', 'h1#title']) ??
        getMetaContent(html, 'og:title');

    let price = parsePrice($('.a-price:not(.a-text-price) span.a-offscreen').first().text());
    if (price == null) {
        const whole = $('.a-price .a-price-whole').first().text().replace(/[^\d]/g, '');
        const fraction = $('.a-price .a-price-fraction').first().text().replace(/[^\d]/g, '');
        if (whole && fraction) price = parsePrice(`${whole}.${fraction}`);
    }

    const originalPrice =
        parsePrice($('.a-price.a-text-price span.a-offscreen').first().text()) ??
        parsePrice($('.basisPrice .a-offscreen').first().text());

    const availabilityText = cheerioPick($, ['#availability span', '#outOfStock']);
    let inStock: boolean | null = null;
    if (availabilityText) {
        const lower = availabilityText.toLowerCase();
        if (lower.includes('in stock')) inStock = true;
        else if (lower.includes('out of stock') || lower.includes('unavailable')) inStock = false;
    }
    if (inStock == null && ($('#add-to-cart-button, #buy-now-button').length > 0)) inStock = true;

    const ratingText = cheerioPick($, ['span[data-hook="rating-out-of-text"]', '#acrPopover span.a-icon-alt']);
    const reviewText = cheerioPick($, ['#acrCustomerReviewText', 'span[data-hook="total-review-count"]']);

    const brandRaw = cheerioPick($, ['#bylineInfo', 'tr.po-brand td.a-span9 span']);
    const brand = brandRaw?.replace(/^Visit the |^Brand:\s*| Store$/gi, '').trim() || null;

    const highlights: string[] = [];
    const bulletsBlock = html.match(/id="feature-bullets"[\s\S]*?<\/ul>/i);
    if (bulletsBlock) {
        for (const match of bulletsBlock[0].matchAll(/<span class="a-list-item">([^<]{4,300})/gi)) {
            if (highlights.length >= 8) break;
            const text = match[1].trim();
            if (text) highlights.push(text);
        }
    }

    const categories: string[] = [];
    $('#wayfinding-breadcrumbs_feature_div a, #dp-breadcrumbs a').each((_, el) => {
        const text = $(el).text().trim();
        if (text) categories.push(text);
    });

    const imageUrls = extractAmazonImages(html);

    return {
        featureType: 'product_details',
        country,
        scrapedAt: nowIso(),
        url: productUrl(asin, country),
        asin: asin.toUpperCase(),
        title,
        price,
        currency: marketplace.currency,
        originalPrice: originalPrice && price && originalPrice > price ? originalPrice : null,
        inStock,
        rating: parseRating(ratingText),
        reviewCount: parseReviewCount(reviewText),
        brand,
        seller: cheerioPick($, ['#sellerProfileTriggerId', '#merchant-info', '#tabular-buybox-truncate-0 span']),
        description: truncateText(cheerioPick($, ['#productDescription p', '#featurebullets_feature_div']), 500),
        highlights,
        imageUrls,
        categories,
        availabilityText,
    };
}

export { calcDiscountPercent };
