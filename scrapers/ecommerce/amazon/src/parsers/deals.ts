import type { CheerioAPI } from 'cheerio';
import type { AmazonCountryCode, DealRecord } from '../types.js';
import { buildAmazonUrl, getMarketplace } from '../config/countries.js';
import { calcDiscountPercent, nowIso, parsePrice, parseRating, parseReviewCount } from '../utils/parsing.js';

export function buildDealsUrl(
    country: AmazonCountryCode,
    offset: number,
    options: {
        categories?: string;
        minProductStarRating?: string;
        priceRange?: string;
        discountRange?: string;
    },
): string {
    const params = new URLSearchParams();
    params.set('offset', String(offset));

    if (options.categories?.trim()) {
        params.set('category', options.categories.split(',')[0].trim());
    }

    const starMap: Record<string, string> = { '1': '1', '2': '2', '3': '3', '4': '4' };
    if (options.minProductStarRating && options.minProductStarRating !== 'ALL') {
        params.set('stars', starMap[options.minProductStarRating] ?? options.minProductStarRating);
    }

    if (options.priceRange && options.priceRange !== 'ALL') {
        params.set('price', options.priceRange);
    }

    if (options.discountRange && options.discountRange !== 'ALL') {
        params.set('discount', options.discountRange);
    }

    return buildAmazonUrl(`/gp/goldbox?${params.toString()}`, country);
}

export function parseDealsPage(
    html: string,
    $: CheerioAPI,
    country: AmazonCountryCode,
    _url: string,
): DealRecord[] {
    const marketplace = getMarketplace(country);
    const records: DealRecord[] = [];
    const scrapedAt = nowIso();
    const seen = new Set<string>();

    $(
        '[data-testid="deal-card"], .DealGridItem-module__dealItem, .dcl-product-wrapper, .dcl-product, .a-section.octopus-dlp-asin-section',
    ).each((_, el) => {
        const node = $(el);
        const productNode = node.hasClass('dcl-product-wrapper') ? node.find('.dcl-product').first() : node;
        const link = productNode.find('a.dcl-product-link, a[href*="/dp/"]').first();
        const href = link.attr('href') ?? '';
        const asinMatch =
            href.match(/\/dp\/([A-Z0-9]{10})/i) ??
            (node.attr('data-csa-c-item-id') ?? '').match(/amzn1\.asin\.([A-Z0-9]{10})/i);
        const asin = asinMatch?.[1]?.toUpperCase();
        if (!asin || seen.has(asin)) return;
        seen.add(asin);

        const title =
            productNode.find('[data-testid="deal-title"], .dcl-product-label, .DealContent-module__truncate_sWbxETx42dPanchdR_tj')
                .first()
                .text()
                .trim() || null;
        const price = parsePrice(
            productNode.find('.dcl-product-price-new span.a-offscreen, .a-price span.a-offscreen, [data-testid="deal-price"]').first().text(),
        );
        const originalPrice = parsePrice(
            productNode.find('.dcl-product-price-old span.a-offscreen, .a-text-price span.a-offscreen, [data-testid="list-price"]').first().text(),
        );
        const rating = parseRating(productNode.find('.a-icon-alt').first().text());
        const reviewCount = parseReviewCount(productNode.find('.a-size-small.a-color-base').first().text());
        const imageUrl = productNode.find('img').attr('src') ?? null;
        const dealBadge =
            productNode.find('[data-testid="deal-badge"], .badgeLabel, [class*="_badgeLabel_"] span').first().text().trim() ||
            null;

        records.push({
            featureType: 'deals',
            country,
            scrapedAt,
            url: `https://${marketplace.domain}/dp/${asin}`,
            asin,
            title,
            price,
            currency: marketplace.currency,
            originalPrice,
            discountPercent: price && originalPrice ? calcDiscountPercent(price, originalPrice) : null,
            rating,
            reviewCount,
            imageUrl,
            dealBadge,
        });
    });

    if (!records.length) {
        const asinPatterns = [
            /data-asin=["']([A-Z0-9]{10})["']/gi,
            /data-csa-c-item-id="amzn1\.asin\.([A-Z0-9]{10})/gi,
            /\/dp\/([A-Z0-9]{10})/gi,
        ];
        for (const pattern of asinPatterns) {
            for (const match of html.matchAll(pattern)) {
                const asin = match[1].toUpperCase();
                if (seen.has(asin)) continue;
                seen.add(asin);
                records.push({
                    featureType: 'deals',
                    country,
                    scrapedAt,
                    url: `https://${marketplace.domain}/dp/${asin}`,
                    asin,
                    title: null,
                    price: null,
                    currency: marketplace.currency,
                    originalPrice: null,
                    discountPercent: null,
                    rating: null,
                    reviewCount: null,
                    imageUrl: null,
                    dealBadge: null,
                });
            }
        }
    }

    return records;
}

export function hasMoreDeals(html: string, currentOffset: number): boolean {
    return new RegExp(`offset=${currentOffset + 30}`, 'i').test(html);
}
