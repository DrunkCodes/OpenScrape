import type { CheerioAPI } from 'cheerio';
import type { EbayCountryCode, ItemSpecific, ProductDetailsRecord, SellerInfo } from '../types.js';
import { getMarketplace, productUrl } from '../config/countries.js';
import {
    extractEbayEmbeddedData,
    parseEbayRich,
} from '../utils/ebayHelpers.js';
import {
    getMetaContent,
    nowIso,
    parsePrice,
    parseReviewCount,
    pickText,
    truncateText,
} from '../utils/parsing.js';

function extractEbayImages(html: string, $: CheerioAPI): string[] {
    const images = new Set<string>();
    const og = getMetaContent(html, 'og:image');
    if (og) images.add(og);

    $('img[data-zoom-src], .ux-image-carousel img, .ux-image-filmstrip img, #icImg').each((_, el) => {
        const src = $(el).attr('data-zoom-src') ?? $(el).attr('src');
        if (src && src.startsWith('http')) images.add(src);
    });

    for (const match of html.matchAll(/"imageUrl"\s*:\s*"(https?:[^"]+)"/gi)) {
        images.add(match[1].replace(/\\u002F/g, '/'));
    }

    return [...images].slice(0, 20);
}

function parseItemSpecifics($: CheerioAPI): ItemSpecific[] {
    const specifics: ItemSpecific[] = [];

    $('.ux-labels-values, .itemAttr tr, dl.ux-labels-values').each((_, el) => {
        const node = $(el);
        const name =
            node.find('.ux-labels-values__labels, dt, .attrLabels').first().text().replace(/\s+/g, ' ').trim();
        const value =
            node.find('.ux-labels-values__values, dd, .attrLabels + td').first().text().replace(/\s+/g, ' ').trim();
        if (name && value && specifics.length < 40) {
            specifics.push({ name, value });
        }
    });

    return specifics;
}

function parseSellerInfo($: CheerioAPI, html: string, embeddedSeller: string | null): SellerInfo {
    const username =
        embeddedSeller ??
        pickText($, [
            '.x-sellercard-atf__info__about-seller a',
            '.ux-seller-section__seller-name a',
            '[data-testid="x-sellercard-atf__about-seller"] a',
        ]);

    const feedbackText = pickText($, [
        '.x-sellercard-atf__info__about-seller',
        '.ux-seller-section__seller-rating',
        '.x-sellercard-atf__data-item',
    ]);

    const feedbackScore =
        parseReviewCount(html.match(/"feedbackScore"\s*:\s*"?([\d.KM,]+)"?/i)?.[1]) ??
        parseReviewCount(feedbackText?.match(/\(([\d,]+)\)/)?.[1]);

    const positiveFeedbackPercent =
        parseReviewCount(html.match(/"positiveFeedbackPercent"\s*:\s*([\d.]+)/)?.[1]) ??
        parseReviewCount(feedbackText?.match(/([\d.]+)%\s*positive/i)?.[1]);

    const feedbackPercent =
        parseReviewCount(html.match(/"feedbackPercentage"\s*:\s*([\d.]+)/)?.[1]) ??
        positiveFeedbackPercent ??
        parseReviewCount(feedbackText?.match(/([\d.]+)%/)?.[1]);

    const itemsSold =
        parseSellerItemsSold(html) ??
        parseReviewCount(feedbackText?.match(/([\d,]+)\+?\s+(?:items?\s+)?sold/i)?.[1]);

    const storeName = pickText($, ['.x-sellercard-atf__store-name', '.ux-seller-section__store-name']);

    return {
        username,
        feedbackScore,
        feedbackPercentage: positiveFeedbackPercent ?? feedbackPercent,
        feedbackPercent,
        positiveFeedbackPercent,
        itemsSold,
        storeName,
    };
}

function parseSellerItemsSold(html: string): number | null {
    return (
        parseReviewCount(html.match(/"itemsSold"\s*:\s*"?([\d.KM,]+)"?/i)?.[1]) ??
        parseReviewCount(html.match(/"totalSalesCount"\s*:\s*"?([\d.KM,]+)"?/i)?.[1]) ??
        parseReviewCount(html.match(/"soldItemsCount"\s*:\s*"?([\d.KM,]+)"?/i)?.[1])
    );
}

function detectBuyingFormat(html: string, $: CheerioAPI): string | null {
    const text = $('body').text().toLowerCase();
    if (text.includes('best offer') || html.includes('"bestOfferEnabled":true')) return 'accepts_offers';
    if (text.includes('current bid') || text.includes('place bid') || html.includes('"listingType":"AUCTION"')) {
        return 'auction';
    }
    if (html.includes('"listingType":"FIXED_PRICE"') || text.includes('buy it now')) return 'buy_it_now';
    return null;
}

function parseQuantity($: CheerioAPI, html: string): number | null {
    const qtyText = pickText($, ['.x-quantity__availability span', '.qtyTxt', '#qtySubTxt']);
    const fromDom = parseReviewCount(qtyText?.match(/(\d+)/)?.[1]);
    if (fromDom != null) return fromDom;
    return parseReviewCount(html.match(/"quantity"\s*:\s*(\d+)/)?.[1]);
}

export function parseProductDetailsPage(
    html: string,
    $: CheerioAPI,
    itemId: string,
    country: EbayCountryCode,
): ProductDetailsRecord {
    const marketplace = getMarketplace(country);
    const fromJson = parseEbayRich(html);
    const embedded = extractEbayEmbeddedData(html);

    const title =
        fromJson.title ??
        embedded.title ??
        pickText($, ['h1.x-item-title__mainTitle', '#itemTitle', 'h1.it-ttl', 'h1']) ??
        getMetaContent(html, 'og:title')?.replace(/\s*\|\s*eBay\s*$/i, '').trim() ??
        null;

    const price =
        fromJson.currentPrice ??
        embedded.currentPrice ??
        parsePrice($('.x-price-primary span').text()) ??
        parsePrice($('#prcIsum').text()) ??
        parsePrice($('.display-price').text()) ??
        parsePrice($('[itemprop="price"]').attr('content'));

    const condition =
        fromJson.condition ??
        pickText($, ['.x-item-condition-text', '.u-flL.condText', '.ux-labels-values--condition .ux-textspans']);

    const shipping =
        pickText($, [
            '.ux-labels-values--shipping .ux-textspans',
            '#fshippingCost',
            '.ux-shippingCost',
            '.vi-acc-del-range',
        ]);

    const description =
        truncateText(
            fromJson.description ??
                pickText($, ['#desc_div', '#viTabs_0_is', '.x-item-description']) ??
                getMetaContent(html, 'og:description'),
            2000,
        );

    const imageUrls = extractEbayImages(html, $);
    const itemSpecifics = parseItemSpecifics($);
    const seller = parseSellerInfo($, html, fromJson.seller ?? embedded.seller ?? null);

    return {
        featureType: 'product_details',
        country,
        scrapedAt: nowIso(),
        itemId,
        url: productUrl(itemId, country),
        title,
        price,
        currency: fromJson.currency ?? marketplace.currency,
        condition,
        buyingFormat: detectBuyingFormat(html, $),
        quantity: parseQuantity($, html),
        shipping,
        itemSpecifics,
        description,
        imageUrls: imageUrls.length ? imageUrls : (fromJson.imageUrls ?? []),
        seller,
        sellerUsername: seller.username,
        sellerFeedbackScore: seller.feedbackScore,
        sellerFeedbackPercent: seller.feedbackPercent ?? seller.feedbackPercentage,
        sellerPositiveFeedbackPercent: seller.positiveFeedbackPercent ?? seller.feedbackPercentage,
        sellerItemsSold: seller.itemsSold,
    };
}
