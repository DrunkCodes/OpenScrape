import type { CheerioAPI } from 'cheerio';
import type { DealRecord, EbayCountryCode } from '../types.js';
import { dealsUrl, getMarketplace } from '../config/countries.js';
import {
    calcDiscountPercent,
    extractItemIdFromUrl,
    nowIso,
    parsePrice,
    parseRating,
    parseReviewCount,
} from '../utils/parsing.js';
import { DEALS_WAIT_SELECTOR } from '../utils/html.js';

export function buildDealsUrl(
    country: EbayCountryCode,
    offset: number,
    options: { categoryId?: string } = {},
): string {
    const params = new URLSearchParams();
    if (offset > 0) params.set('offset', String(offset));
    if (options.categoryId?.trim()) params.set('category', options.categoryId.trim());

    const base = dealsUrl(country);
    const query = params.toString();
    return query ? `${base}?${query}` : base;
}

function parseDealsFromEmbedded(html: string, country: EbayCountryCode, pageUrl: string): DealRecord[] {
    const marketplace = getMarketplace(country);
    const scrapedAt = nowIso();
    const records: DealRecord[] = [];
    const seen = new Set<string>();

    for (const block of html.matchAll(/"itemId"\s*:\s*"(\d{9,})"([\s\S]{0,5000})/gi)) {
        const itemId = block[1];
        if (seen.has(itemId)) continue;

        const slice = block[2];
        const hasDealSignal =
            /deal|discount|wasPrice|originalPrice|markdown/i.test(slice) ||
            /"isDeal"\s*:\s*true/i.test(slice);
        if (!hasDealSignal && !pageUrl.includes('/deals')) continue;

        seen.add(itemId);

        let title: string | null = null;
        const titleMatch = slice.match(/"(?:title|itemTitle)"\s*:\s*"((?:\\.|[^"\\])*)"/i);
        if (titleMatch) {
            try {
                title = JSON.parse(`"${titleMatch[1]}"`);
            } catch {
                title = titleMatch[1].replace(/\\"/g, '"');
            }
        }

        const price =
            parsePrice(slice.match(/"displayPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"currentPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"price"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '');

        const originalPrice =
            parsePrice(slice.match(/"wasPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"originalPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"strikethroughPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '');

        const discountPercent =
            parseReviewCount(slice.match(/"discountPercent"\s*:\s*([\d.]+)/)?.[1]) ??
            (price && originalPrice ? calcDiscountPercent(price, originalPrice) : null);

        records.push({
            featureType: 'deals',
            country,
            scrapedAt,
            url: `https://${marketplace.domain}/itm/${itemId}`,
            itemId,
            title,
            price,
            currency: marketplace.currency,
            originalPrice,
            discountPercent,
            rating: parseRating(slice.match(/"averageStarRating"\s*:\s*([\d.]+)/)?.[1]),
            reviewCount: parseReviewCount(slice.match(/"reviewCount"\s*:\s*(\d+)/)?.[1]),
            imageUrl: slice.match(/"imageUrl"\s*:\s*"(https?:[^"]+)"/)?.[1]?.replace(/\\u002F/g, '/') ?? null,
            dealBadge:
                slice.match(/"dealBadge"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\u002F/g, '/') ??
                slice.match(/"badgeText"\s*:\s*"([^"]+)"/)?.[1] ??
                null,
        });
    }

    return records;
}

export function parseDealsPage(
    html: string,
    $: CheerioAPI,
    country: EbayCountryCode,
    pageUrl: string,
): DealRecord[] {
    const marketplace = getMarketplace(country);
    const scrapedAt = nowIso();
    const records: DealRecord[] = [];
    const seen = new Set<string>();

    const cardSelectors = [
        '.ebayui-dne-item-card',
        '.dne-itemtile',
        '.deals-card',
        '[data-testid="item-card"]',
        'li.s-card',
        'li.s-item',
    ];

    for (const selector of cardSelectors) {
        $(selector).each((_, el) => {
            const node = $(el);
            const link = node.find('a[href*="/itm/"]').first();
            const href = link.attr('href') ?? '';
            const itemId = extractItemIdFromUrl(href);
            if (!itemId || seen.has(itemId)) return;
            seen.add(itemId);

            const title =
                node
                    .find('.dne-itemtile-title, .s-card__title, .s-item__title, [role="heading"]')
                    .first()
                    .text()
                    .replace(/\s+/g, ' ')
                    .trim() || null;

            const priceText = node
                .find('.dne-itemtile-price, .s-card__price, .s-item__price, .x-price-primary')
                .first()
                .text();
            const price = parsePrice(priceText);

            const originalText = node
                .find('.dne-itemtile-original-price, .STRIKETHROUGH, .s-card__old-price, .s-item__original-price')
                .first()
                .text();
            const originalPrice = parsePrice(originalText);

            const dealBadge =
                node.find('.dne-itemtile-badge, .s-card__badge, .s-item__badge').first().text().trim() || null;

            const imageUrl =
                node.find('img').first().attr('src') ??
                node.find('img').first().attr('data-src') ??
                null;

            records.push({
                featureType: 'deals',
                country,
                scrapedAt,
                url: href.startsWith('http')
                    ? href.split('?')[0]
                    : `https://${marketplace.domain}/itm/${itemId}`,
                itemId,
                title,
                price,
                currency: marketplace.currency,
                originalPrice,
                discountPercent: price && originalPrice ? calcDiscountPercent(price, originalPrice) : null,
                rating: parseRating(node.find('.star-rating, .ebay-review-star-rating').attr('aria-label')),
                reviewCount: parseReviewCount(node.text().match(/\(([\d,]+)\)/)?.[1]),
                imageUrl,
                dealBadge,
            });
        });

        if (records.length) break;
    }

    if (!records.length) {
        return parseDealsFromEmbedded(html, country, pageUrl);
    }

    return records;
}

export function hasMoreDeals(html: string, currentOffset: number, pageSize = 24): boolean {
    return (
        new RegExp(`[?&]offset=${currentOffset + pageSize}(?:&|$)`, 'i').test(html) ||
        /aria-label=["']Go to next page["']/i.test(html)
    );
}

export function filterDealsByDiscount(deals: DealRecord[], minDiscountPercent: number): DealRecord[] {
    if (minDiscountPercent <= 0) return deals;
    return deals.filter((deal) => (deal.discountPercent ?? 0) >= minDiscountPercent);
}

export { DEALS_WAIT_SELECTOR };
