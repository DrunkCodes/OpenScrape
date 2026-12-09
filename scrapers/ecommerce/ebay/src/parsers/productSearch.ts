import type { Cheerio, CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type {
    BuyingFormat,
    EbayCountryCode,
    SearchCondition,
    SearchProductRecord,
    SearchSortBy,
    ShowOnlyFilter,
} from '../types.js';
import { buildEbayUrl, getMarketplace } from '../config/countries.js';
import { extractItemIdFromUrl, nowIso, parsePrice, parseReviewCount } from '../utils/parsing.js';
import { SEARCH_WAIT_SELECTOR } from '../utils/html.js';

const SORT_PARAMS: Record<SearchSortBy, string | undefined> = {
    best_match: undefined,
    price_lowest: '15',
    price_highest: '16',
    ending_soonest: '1',
    newly_listed: '10',
    distance: '7',
};

const CONDITION_PARAMS: Record<SearchCondition, string | undefined> = {
    all: undefined,
    new: '1000',
    used: '3000',
    not_specified: undefined,
    open_box: '1500',
    manufacturer_refurbished: '2000',
    seller_refurbished: '2500',
    for_parts: '7000',
};

const SHOW_ONLY_PARAMS: Record<ShowOnlyFilter, string> = {
    sold_items: 'LH_Sold=1',
    completed_items: 'LH_Completed=1',
    free_shipping: 'LH_FS=1',
    returns_accepted: 'LH_RPA=1',
    authorized_seller: 'LH_AS=1',
    deals: 'LH_Deals=1',
};

const BUYING_FORMAT_PARAMS: Partial<Record<BuyingFormat, string>> = {
    buy_it_now: 'LH_BIN=1',
    auction: 'LH_Auction=1',
    accepts_offers: 'LH_BO=1',
};

export interface SearchUrlOptions {
    sort?: SearchSortBy;
    condition?: SearchCondition;
    buyingFormat?: BuyingFormat | BuyingFormat[];
    minPrice?: number;
    maxPrice?: number;
    showOnly?: ShowOnlyFilter | ShowOnlyFilter[];
}

export function buildSearchUrl(
    keyword: string,
    country: EbayCountryCode,
    page: number,
    options: SearchUrlOptions = {},
): string {
    const params = new URLSearchParams();
    params.set('_nkw', keyword.trim());
    if (page > 1) params.set('_pgn', String(page));

    const sort = SORT_PARAMS[options.sort ?? 'best_match'];
    if (sort) params.set('_sop', sort);

    const conditionCode = CONDITION_PARAMS[options.condition ?? 'all'];
    if (conditionCode) params.set('LH_ItemCondition', conditionCode);

    if (options.minPrice != null && options.minPrice > 0) {
        params.set('_udlo', String(options.minPrice));
    }
    if (options.maxPrice != null && options.maxPrice > 0) {
        params.set('_udhi', String(options.maxPrice));
    }

    const formats = normalizeArray(options.buyingFormat);
    for (const format of formats) {
        const part = BUYING_FORMAT_PARAMS[format];
        if (!part) continue;
        const [key, value] = part.split('=');
        params.set(key, value);
    }

    const showOnly = normalizeArray(options.showOnly);
    for (const filter of showOnly) {
        const part = SHOW_ONLY_PARAMS[filter];
        const [key, value] = part.split('=');
        params.set(key, value);
    }

    return buildEbayUrl(`/sch/i.html?${params.toString()}`, country);
}

function normalizeArray<T>(value: T | T[] | undefined): T[] {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

interface CardAttributeFields {
    priceText: string | null;
    shippingText: string | null;
    sellerUsername: string | null;
    sellerFeedbackScore: number | null;
    sellerFeedbackPercent: number | null;
    bidCount: number | null;
    buyingFormatHint: string | null;
}

interface EmbeddedListingFields {
    price: number | null;
    currency: string | null;
    shippingCost: string | null;
    condition: string | null;
    sellerUsername: string | null;
    sellerFeedbackScore: number | null;
    sellerFeedbackPercent: number | null;
    sellerPositiveFeedbackPercent: number | null;
    sellerItemsSold: number | null;
    title: string | null;
    imageUrl: string | null;
}

const PRICE_ROW_RE = /^\$[\d,]/;
const SHIPPING_ROW_RE = /^\+\$|^free delivery|^free shipping|\bdelivery$|\bshipping$/i;
const SELLER_ROW_RE = /^(\S+)\s+([\d.]+)%\s+positive\s+\(([^)]+)\)/i;
const BID_ROW_RE = /^(\d[\d,]*)\s+bids?\b/i;

function normalizeCardText(text: string | null | undefined): string {
    return (text ?? '').replace(/\s+/g, ' ').trim();
}

function extractPrimaryPriceText(text: string): string {
    const trimmed = normalizeCardText(text);
    if (!trimmed) return '';
    const rangeMatch = trimmed.match(/\$[\d,]+(?:\.\d{2})?\s+to\s+\$[\d,]+(?:\.\d{2})?/i);
    if (rangeMatch) return rangeMatch[0].split(/\s+to\s+/i)[0]?.trim() ?? trimmed;
    const firstAmount = trimmed.match(/\$[\d,]+(?:\.\d{2})?/);
    return firstAmount?.[0] ?? trimmed;
}

function parseFeedbackScore(text: string | null | undefined): number | null {
    const cleaned = normalizeCardText(text).replace(/,/g, '').toUpperCase();
    if (!cleaned) return null;
    const suffixMatch = cleaned.match(/^([\d.]+)([KM])?$/);
    if (suffixMatch) {
        let value = parseFloat(suffixMatch[1]);
        if (!Number.isFinite(value)) return null;
        if (suffixMatch[2] === 'K') value *= 1_000;
        if (suffixMatch[2] === 'M') value *= 1_000_000;
        return Math.round(value);
    }
    return parseReviewCount(cleaned);
}

function parseCardAttributeRows($: CheerioAPI, node: Cheerio<AnyNode>): CardAttributeFields {
    const rows: string[] = [];
    node.find('.s-card__attribute-row, .s-card__footer--row').each((_, el) => {
        const text = normalizeCardText($(el).text());
        if (text) rows.push(text);
    });

    let priceText: string | null = null;
    let shippingText: string | null = null;
    let sellerUsername: string | null = null;
    let sellerFeedbackScore: number | null = null;
    let sellerFeedbackPercent: number | null = null;
    let bidCount: number | null = null;
    let buyingFormatHint: string | null = null;

    for (const row of rows) {
        if (!priceText && PRICE_ROW_RE.test(row)) {
            priceText = extractPrimaryPriceText(row);
            continue;
        }
        if (!shippingText && SHIPPING_ROW_RE.test(row)) {
            shippingText = row;
            continue;
        }
        const sellerMatch = row.match(SELLER_ROW_RE);
        if (sellerMatch) {
            sellerUsername = sellerMatch[1];
            sellerFeedbackPercent = parseReviewCount(sellerMatch[2]);
            sellerFeedbackScore = parseFeedbackScore(sellerMatch[3]);
            continue;
        }
        const bidMatch = row.match(BID_ROW_RE);
        if (bidMatch) {
            bidCount = parseReviewCount(bidMatch[1]);
            continue;
        }
        if (/buy it now|or best offer|best offer accepted|auction/i.test(row)) {
            buyingFormatHint = row;
        }
    }

    return { priceText, shippingText, sellerUsername, sellerFeedbackScore, sellerFeedbackPercent, bidCount, buyingFormatHint };
}

function extractPriceTextFromCard($: CheerioAPI, node: Cheerio<AnyNode>, link: Cheerio<AnyNode>): string {
    const attributeFields = parseCardAttributeRows($, node);
    if (attributeFields.priceText) return attributeFields.priceText;

    const directSelectors = [
        '.s-card__price',
        '.s-item__price',
        'span.su-styled-text.primary.bold',
        'span.su-styled-text--emphasis',
        '.x-price-primary',
    ];
    for (const selector of directSelectors) {
        const text = normalizeCardText(node.find(selector).first().text());
        if (text) return extractPrimaryPriceText(text);
    }

    const ariaLabel = link.attr('aria-label') ?? '';
    const ariaPrice = ariaLabel.match(/\$[\d,]+(?:\.\d{2})?/);
    if (ariaPrice) return ariaPrice[0];

    return '';
}

function extractConditionFromCard(node: Cheerio<AnyNode>): string | null {
    const subtitle = normalizeCardText(
        node.find('.s-card__subtitle, .s-item__subtitle .SECONDARY_INFO, .s-item__condition').first().text(),
    );
    if (!subtitle) return null;
    const condition = subtitle.split('·')[0]?.trim();
    return condition || null;
}

function resolveSearchCardNode($: CheerioAPI, el: Element): Cheerio<AnyNode> {
    const node = $(el);
    const card = node.closest('li.s-card, li.s-item');
    return card.length ? card : node;
}

function buildEmbeddedListingIndex(html: string): Map<string, EmbeddedListingFields> {
    const index = new Map<string, EmbeddedListingFields>();

    for (const block of html.matchAll(/"itemId"\s*:\s*"(\d{9,})"([\s\S]{0,4000})/gi)) {
        const itemId = block[1];
        if (index.has(itemId)) continue;

        const slice = block[2];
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
            parsePrice(slice.match(/"binPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"currentPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"price"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '');

        const currency =
            slice.match(/"currency"\s*:\s*"([A-Z]{3})"/)?.[1] ??
            slice.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/)?.[1] ??
            null;

        const shippingValue = slice.match(/"logisticsCost"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1];
        const shippingCost =
            shippingValue === '0' || shippingValue === '0.0'
                ? 'Free delivery'
                : shippingValue != null
                  ? `+$${shippingValue} delivery`
                  : slice.match(/"shippingCost"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\u002F/g, '/') ?? null;

        const condition =
            slice.match(/"condition"\s*:\s*"([^"]+)"/)?.[1] ??
            slice.match(/"itemCondition"\s*:\s*"([^"]+)"/)?.[1] ??
            null;

        const imageUrl = slice.match(/"imageUrl"\s*:\s*"(https?:[^"]+)"/)?.[1]?.replace(/\\u002F/g, '/') ?? null;

        const feedbackPercent =
            parseReviewCount(slice.match(/"positiveFeedbackPercent"\s*:\s*([\d.]+)/)?.[1]) ??
            parseReviewCount(slice.match(/"feedbackPercentage"\s*:\s*([\d.]+)/)?.[1]);

        index.set(itemId, {
            price,
            currency,
            shippingCost,
            condition,
            sellerUsername:
                slice.match(/"sellerUserName"\s*:\s*"([^"]+)"/)?.[1] ??
                slice.match(/"sellerName"\s*:\s*"([^"]+)"/)?.[1] ??
                null,
            sellerFeedbackScore: parseFeedbackScore(slice.match(/"feedbackScore"\s*:\s*"?([\d.KM]+)"?/i)?.[1]),
            sellerFeedbackPercent: feedbackPercent,
            sellerPositiveFeedbackPercent: feedbackPercent,
            sellerItemsSold: parseFeedbackScore(slice.match(/"itemsSold"\s*:\s*"?([\d.KM]+)"?/i)?.[1]),
            title,
            imageUrl,
        });
    }

    return index;
}

function mergeEmbeddedFields(
    record: Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>,
    embedded: EmbeddedListingFields | undefined,
    defaultCurrency: string,
): Omit<SearchProductRecord, 'featureType' | 'scrapedAt'> {
    if (!embedded) return record;
    return {
        ...record,
        title: record.title ?? embedded.title,
        price: record.price ?? embedded.price,
        currency: embedded.currency ?? record.currency ?? defaultCurrency,
        shippingCost: record.shippingCost ?? embedded.shippingCost,
        condition: record.condition ?? embedded.condition,
        sellerUsername: record.sellerUsername ?? embedded.sellerUsername,
        sellerFeedbackScore: record.sellerFeedbackScore ?? embedded.sellerFeedbackScore,
        sellerFeedbackPercent:
            record.sellerFeedbackPercent ?? embedded.sellerFeedbackPercent ?? embedded.sellerPositiveFeedbackPercent,
        sellerPositiveFeedbackPercent:
            record.sellerPositiveFeedbackPercent ??
            embedded.sellerPositiveFeedbackPercent ??
            record.sellerFeedbackPercent ??
            embedded.sellerFeedbackPercent,
        sellerItemsSold: record.sellerItemsSold ?? embedded.sellerItemsSold,
        imageUrl: record.imageUrl ?? embedded.imageUrl,
    };
}

export function parseSearchResults(
    html: string,
    $: CheerioAPI,
    country: EbayCountryCode,
    keyword: string,
    startPosition: number,
): Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[] {
    const marketplace = getMarketplace(country);
    const results: Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[] = [];
    const seen = new Set<string>();
    const embeddedIndex = buildEmbeddedListingIndex(html);

    let itemNodes = $('li.s-card, li.s-item').toArray();
    if (!itemNodes.length) {
        itemNodes = $('.srp-results li.s-card, .srp-results li.s-item, .srp-river-results li').toArray();
    }
    if (!itemNodes.length) {
        itemNodes = $('.srp-results li, .srp-river-results li').toArray();
    }

    for (let index = 0; index < itemNodes.length; index++) {
        const node = resolveSearchCardNode($, itemNodes[index] as Element);
        const link = node.find('a.s-card__link[href*="/itm/"], a.s-item__link[href*="/itm/"], a[href*="/itm/"]').first();
        const href = link.attr('href') ?? '';
        const itemId =
            extractItemIdFromUrl(href) ??
            node.attr('data-view')?.match(/iid:(\d+)/)?.[1] ??
            node.find('[data-itm]').attr('data-itm') ??
            '';

        if (!itemId || seen.has(itemId)) continue;
        if (node.hasClass('s-item__before-answer') || /\/itm\/(?:123456|000)\b/i.test(href)) continue;

        const titleRaw =
            node
                .find('.s-card__title .su-styled-text, .s-card__title, .s-item__title span, .s-item__title, [role="heading"]')
                .first()
                .text()
                .replace(/^New Listing\s*/i, '')
                .replace(/\s*Opens in a new window or tab\s*$/i, '')
                .trim();
        if (!titleRaw || /^shop on ebay$/i.test(titleRaw)) continue;
        seen.add(itemId);

        const title = titleRaw || null;
        const attributeFields = parseCardAttributeRows($, node);

        const priceText = extractPriceTextFromCard($, node, link);
        const price = parsePrice(priceText);

        const shippingCost =
            attributeFields.shippingText ??
            (normalizeCardText(
                node
                    .find('.s-item__shipping, .s-item__logisticsCost, .s-card__shipping, span.su-styled-text.secondary')
                    .filter((_, el) => SHIPPING_ROW_RE.test(normalizeCardText($(el).text())))
                    .first()
                    .text(),
            ) || null);

        const condition = extractConditionFromCard(node);

        const buyingFormat = detectBuyingFormat(
            [node.text(), attributeFields.buyingFormatHint ?? ''].join(' '),
            priceText,
        );

        const bidText = node.find('.s-item__bidCount, .s-item__bids, .s-card__bidCount').first().text();
        const bidCount = attributeFields.bidCount ?? parseReviewCount(bidText);

        const timeLeft = node.find('.s-item__time-left, .s-item__time, .s-card__time').first().text().trim() || null;

        const sellerText = node.find('.s-item__seller-info-text, .s-item__seller-info, .s-card__seller-info').first().text();
        const sellerUsername = attributeFields.sellerUsername ?? sellerText.match(/^([^\s(]+)/)?.[1] ?? null;
        const sellerFeedbackScore =
            attributeFields.sellerFeedbackScore ?? parseFeedbackScore(sellerText.match(/\(([\d.,KM]+)\)/i)?.[1]);
        const sellerFeedbackPercent =
            attributeFields.sellerFeedbackPercent ??
            parseReviewCount(sellerText.match(/([\d.]+)\s*%\s*positive/i)?.[1]);
        const sellerItemsSold =
            parseReviewCount(sellerText.match(/([\d,]+)\+?\s+(?:items?\s+)?sold/i)?.[1]) ??
            parseReviewCount(node.text().match(/([\d,]+)\+?\s+(?:items?\s+)?sold/i)?.[1]);

        const imageUrl =
            node.find('.s-card__image img, .s-item__image-img, img.s-item__image-img').attr('src') ??
            node.find('img').first().attr('src') ??
            null;

        const url = href.startsWith('http')
            ? href.split('?')[0]
            : `https://${marketplace.domain}${href.startsWith('/') ? href : `/${href}`}`.split('?')[0];

        results.push(
            mergeEmbeddedFields(
                {
                    country,
                    itemId,
                    title,
                    url,
                    price,
                    currency: marketplace.currency,
                    shippingCost,
                    condition,
                    buyingFormat,
                    bidCount,
                    timeLeft,
                    sellerUsername,
                    sellerFeedbackScore,
                    sellerFeedbackPercent,
                    sellerPositiveFeedbackPercent: sellerFeedbackPercent,
                    sellerItemsSold,
                    imageUrl,
                    position: startPosition + results.length + 1,
                    keyword,
                },
                embeddedIndex.get(itemId),
                marketplace.currency,
            ),
        );
    }

    if (!results.length) {
        results.push(...parseSearchResultsFromEmbeddedJson(html, country, keyword, startPosition, seen, marketplace));
    }

    if (!results.length) {
        for (const match of html.matchAll(/\/itm\/(?:[^/?#]+\/)?(\d{9,})/gi)) {
            const itemId = match[1];
            if (seen.has(itemId)) continue;
            seen.add(itemId);
            results.push({
                country,
                itemId,
                title: null,
                url: `https://${marketplace.domain}/itm/${itemId}`,
                price: null,
                currency: marketplace.currency,
                shippingCost: null,
                condition: null,
                buyingFormat: null,
                bidCount: null,
                timeLeft: null,
                sellerUsername: null,
                sellerFeedbackScore: null,
                sellerFeedbackPercent: null,
                sellerPositiveFeedbackPercent: null,
                sellerItemsSold: null,
                imageUrl: null,
                position: startPosition + results.length + 1,
                keyword,
            });
            if (results.length >= 50) break;
        }
    }

    return results;
}

function parseSearchResultsFromEmbeddedJson(
    html: string,
    country: EbayCountryCode,
    keyword: string,
    startPosition: number,
    seen: Set<string>,
    marketplace: ReturnType<typeof getMarketplace>,
): Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[] {
    const results: Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[] = [];

    for (const block of html.matchAll(/"itemId"\s*:\s*"(\d{9,})"([\s\S]{0,4000})/gi)) {
        const itemId = block[1];
        if (seen.has(itemId)) continue;
        seen.add(itemId);

        const slice = block[2];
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
            parsePrice(slice.match(/"binPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"currentPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '') ??
            parsePrice(slice.match(/"price"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1] ?? '');
        const imageUrl = slice.match(/"imageUrl"\s*:\s*"(https?:[^"]+)"/)?.[1]?.replace(/\\u002F/g, '/') ?? null;
        const shippingValue = slice.match(/"logisticsCost"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1];
        const shippingCost =
            shippingValue === '0' || shippingValue === '0.0'
                ? 'Free delivery'
                : shippingValue != null
                  ? `+$${shippingValue} delivery`
                  : slice.match(/"shippingCost"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\u002F/g, '/') ?? null;

        const feedbackPercent =
            parseReviewCount(slice.match(/"positiveFeedbackPercent"\s*:\s*([\d.]+)/)?.[1]) ??
            parseReviewCount(slice.match(/"feedbackPercentage"\s*:\s*([\d.]+)/)?.[1]);

        results.push({
            country,
            itemId,
            title,
            url: `https://${marketplace.domain}/itm/${itemId}`,
            price,
            currency: marketplace.currency,
            shippingCost,
            condition:
                slice.match(/"condition"\s*:\s*"([^"]+)"/)?.[1] ??
                slice.match(/"itemCondition"\s*:\s*"([^"]+)"/)?.[1] ??
                null,
            buyingFormat: null,
            bidCount: null,
            timeLeft: null,
            sellerUsername:
                slice.match(/"sellerUserName"\s*:\s*"([^"]+)"/)?.[1] ??
                slice.match(/"sellerName"\s*:\s*"([^"]+)"/)?.[1] ??
                null,
            sellerFeedbackScore: parseFeedbackScore(slice.match(/"feedbackScore"\s*:\s*"?([\d.KM]+)"?/i)?.[1]),
            sellerFeedbackPercent: feedbackPercent,
            sellerPositiveFeedbackPercent: feedbackPercent,
            sellerItemsSold: parseFeedbackScore(slice.match(/"itemsSold"\s*:\s*"?([\d.KM]+)"?/i)?.[1]),
            imageUrl,
            position: startPosition + results.length + 1,
            keyword,
        });
        if (results.length >= 50) break;
    }

    return results;
}

function detectBuyingFormat(text: string, priceText: string): string | null {
    const lower = text.toLowerCase();
    if (lower.includes('best offer') || lower.includes('or best offer')) return 'accepts_offers';
    if (lower.includes('bid') || lower.includes('auction')) return 'auction';
    if (priceText || lower.includes('buy it now')) return 'buy_it_now';
    return null;
}

export function hasNextSearchPage(html: string, currentPage: number): boolean {
    return (
        new RegExp(`[?&]_pgn=${currentPage + 1}(?:&|$)`, 'i').test(html) ||
        /aria-label=["']Go to next page["']/i.test(html) ||
        /class=["'][^"']*pagination__next[^"']*["'][^>]*href=/i.test(html)
    );
}

export function withSearchMeta(
    records: Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[],
): SearchProductRecord[] {
    const scrapedAt = nowIso();
    return records.map((r) => ({ ...r, featureType: 'product_search' as const, scrapedAt }));
}

export { SEARCH_WAIT_SELECTOR };
