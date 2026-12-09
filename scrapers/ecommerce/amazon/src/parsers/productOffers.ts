import type { CheerioAPI } from 'cheerio';
import type { AmazonCountryCode, OfferCondition, OfferRecord } from '../types.js';
import { buildAmazonUrl, getMarketplace } from '../config/countries.js';
import { nowIso, parsePrice } from '../utils/parsing.js';

const CONDITION_QUERY: Record<OfferCondition, string> = {
    NEW: 'new',
    USED_LIKE_NEW: 'usedlikenew',
    USED_VERY_GOOD: 'usedverygood',
    USED_GOOD: 'usedgood',
    USED_ACCEPTABLE: 'usedacceptable',
};

export function parseOfferConditions(input: string | undefined): OfferCondition[] {
    const defaults: OfferCondition[] = ['NEW', 'USED_LIKE_NEW', 'USED_VERY_GOOD', 'USED_GOOD', 'USED_ACCEPTABLE'];
    if (!input?.trim()) return defaults;

    const normalized = input.trim().toLowerCase();
    if (normalized === 'all') return defaults;
    if (normalized === 'new') return ['NEW'];
    if (normalized === 'used') {
        return ['USED_LIKE_NEW', 'USED_VERY_GOOD', 'USED_GOOD', 'USED_ACCEPTABLE'];
    }
    if (normalized === 'refurbished') return ['USED_LIKE_NEW'];

    const allowed = new Set(defaults);
    const parsed = input
        .split(',')
        .map((s) => s.trim().toUpperCase() as OfferCondition)
        .filter((s) => allowed.has(s));
    return parsed.length ? parsed : defaults;
}

export function buildOffersUrl(
    asin: string,
    country: AmazonCountryCode,
    conditions: OfferCondition[],
    startIndex = 0,
): string {
    const params = new URLSearchParams();
    params.set('aod', '1');
    if (startIndex > 0) params.set('startIndex', String(startIndex));
    if (conditions.length && conditions.length < 5) {
        params.set('condition', conditions.map((c) => CONDITION_QUERY[c]).join(','));
    }
    return buildAmazonUrl(`/dp/${asin.toUpperCase()}?${params.toString()}`, country);
}

export function parseOffersPage(
    _html: string,
    $: CheerioAPI,
    asin: string,
    country: AmazonCountryCode,
    startIndex = 0,
): OfferRecord[] {
    const marketplace = getMarketplace(country);
    const records: OfferRecord[] = [];
    const scrapedAt = nowIso();
    const url = buildOffersUrl(asin, country, [], startIndex);

    $('#aod-offer, .a-row.a-spacing-mini.olpOffer, #aod-pinned-offer').each((index, el) => {
        const node = $(el);
        const seller =
            node.find('#aod-offer-soldBy a, .olpSellerName a, #aod-offer-soldBy .a-col-right span, .a-size-small a').first().text().trim() ||
            null;

        const price = parsePrice(
            node.find('.a-price span.a-offscreen, .a-color-price, .a-price-whole').first().text(),
        );

        const condition =
            node.find('#aod-offer-heading, .a-color-secondary, .a-size-medium.a-color-base').first().text().trim() || null;

        const shipping =
            node.find('#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE, .olpShippingInfo, #delivery-message').first().text().trim() ||
            null;

        const isPrime = node.find('.a-icon-prime, i[aria-label*="Prime"]').length > 0;
        const isFba = /fulfilled by amazon/i.test(node.text());

        if (!seller && !price) return;

        records.push({
            featureType: 'product_offers',
            country,
            scrapedAt,
            url,
            asin: asin.toUpperCase(),
            offerIndex: startIndex + index + 1,
            seller,
            price,
            currency: marketplace.currency,
            condition,
            shipping,
            isPrime,
            isFba,
        });
    });

    if (!records.length) {
        const buyboxPrice = parsePrice($('#buybox .a-price span.a-offscreen, #corePrice_feature_div .a-price span.a-offscreen').first().text());
        const buyboxSeller = $('#sellerProfileTriggerId, #merchant-info, #tabular-buybox .tabular-buybox-text').first().text().trim() || null;
        if (buyboxPrice || buyboxSeller) {
            records.push({
                featureType: 'product_offers',
                country,
                scrapedAt,
                url,
                asin: asin.toUpperCase(),
                offerIndex: 1,
                seller: buyboxSeller,
                price: buyboxPrice,
                currency: marketplace.currency,
                condition: 'New',
                shipping: null,
                isPrime: $('#priceBadging_feature_div .a-icon-prime').length > 0,
                isFba: /fulfilled by amazon/i.test($('#fulfillerInfoFeature_feature_div').text()),
            });
        }
    }

    return records;
}

export function hasMoreOffersPages(html: string, currentStartIndex: number): boolean {
    const nextIndex = currentStartIndex + 10;
    return (
        /id=["']aod-show-more-offers["']|Show more/i.test(html) ||
        new RegExp(`startIndex=${nextIndex}`, 'i').test(html)
    );
}
