import type { CheerioAPI } from 'cheerio';
import type { CatalogProductRecord, EbayCountryCode, ItemSpecific } from '../types.js';
import { buildEbayUrl, detectCountryFromUrl } from '../config/countries.js';
import {
    getMetaContent,
    nowIso,
    parsePrice,
    parseRating,
    parseReviewCount,
    pickText,
} from '../utils/parsing.js';

export const CATALOG_WAIT_SELECTOR =
    'h1, meta[property="og:title"], .x-prp-product-details, .ux-labels-values, script[type="application/ld+json"]';

export interface CatalogTarget {
    epid: string;
    url?: string;
}

export function extractEpidFromUrl(url: string): string | null {
    try {
        const parsed = new URL(url);
        const pathMatch = parsed.pathname.match(/\/p\/(?:[^/]+\/)?(\d{8,})/i);
        if (pathMatch) return pathMatch[1];

        const queryEpid = parsed.searchParams.get('epid');
        if (queryEpid && /^\d{8,}$/.test(queryEpid)) return queryEpid;
    } catch {
        const fallback = url.match(/\/p\/(?:[^/?#]+\/)?(\d{8,})/i);
        if (fallback) return fallback[1];
    }
    return null;
}

export function catalogProductUrl(epid: string, country: EbayCountryCode = 'US'): string {
    return buildEbayUrl(`/p/${epid}`, country);
}

export function resolveCatalogTargets(
    catalogEpids: string[] | undefined,
    catalogUrls: string[] | undefined,
): CatalogTarget[] {
    const targets: CatalogTarget[] = [];
    const seen = new Set<string>();

    for (const raw of catalogEpids ?? []) {
        const epid = raw.trim();
        if (!epid || !/^\d{8,}$/.test(epid) || seen.has(epid)) continue;
        seen.add(epid);
        targets.push({ epid });
    }

    for (const rawUrl of catalogUrls ?? []) {
        const url = rawUrl.trim();
        if (!url) continue;
        const epid = extractEpidFromUrl(url);
        if (!epid || seen.has(epid)) continue;
        seen.add(epid);
        targets.push({ epid, url });
    }

    return targets;
}

function parseProductSpecs($: CheerioAPI, html: string): ItemSpecific[] {
    const specs: ItemSpecific[] = [];
    const seen = new Set<string>();

    const addSpec = (name: string | null | undefined, value: string | null | undefined): void => {
        const normalizedName = name?.replace(/\s+/g, ' ').trim();
        const normalizedValue = value?.replace(/\s+/g, ' ').trim();
        if (!normalizedName || !normalizedValue || specs.length >= 60) return;
        const key = normalizedName.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        specs.push({ name: normalizedName, value: normalizedValue });
    };

    $('.ux-labels-values, .x-prp-product-details .ux-labels-values, .product-attributes .ux-labels-values').each(
        (_, el) => {
            const node = $(el);
            addSpec(
                node.find('.ux-labels-values__labels, dt').first().text(),
                node.find('.ux-labels-values__values, dd').first().text(),
            );
        },
    );

    $('dl.ux-labels-values').each((_, el) => {
        const node = $(el);
        addSpec(node.find('dt').first().text(), node.find('dd').first().text());
    });

    for (const block of html.matchAll(
        /"localizedName"\s*:\s*"((?:\\.|[^"\\])*)"\s*,\s*"localizedValues"\s*:\s*\[\s*"((?:\\.|[^"\\])*)"/gi,
    )) {
        try {
            addSpec(JSON.parse(`"${block[1]}"`), JSON.parse(`"${block[2]}"`));
        } catch {
            addSpec(block[1].replace(/\\"/g, '"'), block[2].replace(/\\"/g, '"'));
        }
    }

    return specs;
}

function extractCatalogImages(html: string, $: CheerioAPI): string[] {
    const images = new Set<string>();

    const og = getMetaContent(html, 'og:image');
    if (og) images.add(og);

    $('.ux-image-carousel img, .ux-image-filmstrip img, .x-prp-gallery img, [data-testid="ux-image-carousel"] img').each(
        (_, el) => {
            const src = $(el).attr('data-zoom-src') ?? $(el).attr('src');
            if (src?.startsWith('http')) images.add(src);
        },
    );

    for (const match of html.matchAll(/"imageUrl"\s*:\s*"(https?:[^"]+)"/gi)) {
        images.add(match[1].replace(/\\u002F/g, '/'));
    }
    for (const match of html.matchAll(/"image"\s*:\s*\{\s*"imageUrl"\s*:\s*"(https?:[^"]+)"/gi)) {
        images.add(match[1].replace(/\\u002F/g, '/'));
    }

    return [...images].slice(0, 30);
}

function parsePriceRange(html: string, $: CheerioAPI): string | null {
    const domText = pickText($, [
        '.x-prp-price-range',
        '.prp-price-range',
        '[data-testid="x-prp-price-range"]',
        '.x-price-range',
    ]);
    if (domText) return domText.replace(/\s+/g, ' ').trim();

    const rangeText =
        html.match(/"priceRange"\s*:\s*"([^"]+)"/i)?.[1]?.replace(/\\u0024/g, '$') ??
        html.match(/"priceDisplay"\s*:\s*"([^"]+)"/i)?.[1]?.replace(/\\u0024/g, '$');
    if (rangeText) return rangeText.replace(/\\u002F/g, '/');

    const minPrice =
        parsePrice(html.match(/"minPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1]) ??
        parsePrice(html.match(/"lowPrice"\s*:\s*"?([\d.]+)"?/)?.[1]);
    const maxPrice =
        parsePrice(html.match(/"maxPrice"\s*:\s*\{[^}]*"value"\s*:\s*([\d.]+)/)?.[1]) ??
        parsePrice(html.match(/"highPrice"\s*:\s*"?([\d.]+)"?/)?.[1]);
    const currency =
        html.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/)?.[1] ??
        html.match(/"currency"\s*:\s*"([A-Z]{3})"/)?.[1] ??
        'USD';

    if (minPrice != null && maxPrice != null) {
        return minPrice === maxPrice
            ? `${currency} ${minPrice.toFixed(2)}`
            : `${currency} ${minPrice.toFixed(2)} - ${currency} ${maxPrice.toFixed(2)}`;
    }
    if (minPrice != null) return `${currency} ${minPrice.toFixed(2)}`;
    if (maxPrice != null) return `${currency} ${maxPrice.toFixed(2)}`;

    return null;
}

function parseListingCount(html: string, $: CheerioAPI): number | null {
    const embedded =
        parseReviewCount(html.match(/"listingCount"\s*:\s*(\d+)/i)?.[1]) ??
        parseReviewCount(html.match(/"totalListingCount"\s*:\s*(\d+)/i)?.[1]) ??
        parseReviewCount(html.match(/"itemCount"\s*:\s*(\d+)/i)?.[1]);
    if (embedded != null) return embedded;

    const heading = pickText($, ['.x-prp-all-listings', '.prp-all-listings', 'h2', 'h3']);
    const headingMatch = heading?.match(/([\d,]+)\s+(?:results?|listings?)/i);
    if (headingMatch) return parseReviewCount(headingMatch[1]);

    const bodyMatch = html.match(/All listings for this product[\s\S]{0,200}?([\d,]+)\s+(?:results?|listings?)/i);
    if (bodyMatch) return parseReviewCount(bodyMatch[1]);

    const cardCount = $('.x-prp-product-card, .prp-product-card, [data-testid="x-prp-product-card"]').length;
    return cardCount > 0 ? cardCount : null;
}

function parseIdentifier(
    html: string,
    specs: ItemSpecific[],
    keys: string[],
): string | null {
    for (const key of keys) {
        const jsonMatch = html.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 'i'));
        if (jsonMatch) {
            try {
                return JSON.parse(`"${jsonMatch[1]}"`);
            } catch {
                return jsonMatch[1].replace(/\\"/g, '"');
            }
        }
        const arrayMatch = html.match(new RegExp(`"${key}"\\s*:\\s*\\[\\s*"((?:\\\\.|[^"\\\\])*)"`, 'i'));
        if (arrayMatch) {
            try {
                return JSON.parse(`"${arrayMatch[1]}"`);
            } catch {
                return arrayMatch[1].replace(/\\"/g, '"');
            }
        }
    }

    for (const spec of specs) {
        if (keys.some((key) => spec.name.toLowerCase().includes(key.toLowerCase()))) {
            return spec.value;
        }
    }

    return null;
}

function parseCategory(html: string, $: CheerioAPI): string | null {
    const breadcrumb = pickText($, [
        '.x-prp-breadcrumb',
        '.breadcrumbs',
        'nav[aria-label="Breadcrumb"]',
        '.ux-breadcrumb',
    ]);
    if (breadcrumb) return breadcrumb.replace(/\s+/g, ' ').trim();

    const categoryMatch = html.match(/"categoryPath"\s*:\s*"((?:\\.|[^"\\])*)"/i);
    if (categoryMatch) {
        try {
            return JSON.parse(`"${categoryMatch[1]}"`);
        } catch {
            return categoryMatch[1].replace(/\\"/g, '"').replace(/\\u002F/g, '/');
        }
    }

    const categoryName = html.match(/"categoryName"\s*:\s*"((?:\\.|[^"\\])*)"/i);
    if (categoryName) {
        try {
            return JSON.parse(`"${categoryName[1]}"`);
        } catch {
            return categoryName[1].replace(/\\"/g, '"');
        }
    }

    return null;
}

export function parseCatalogProductPage(
    html: string,
    $: CheerioAPI,
    epid: string,
    country: EbayCountryCode,
    url: string,
): CatalogProductRecord {
    const productSpecs = parseProductSpecs($, html);

    const title =
        pickText($, ['h1.x-prp-title', 'h1[data-testid="x-prp-title"]', 'h1']) ??
        getMetaContent(html, 'og:title')?.replace(/\s*\|\s*eBay\s*$/i, '').trim() ??
        html.match(/"productTitle"\s*:\s*"((?:\\.|[^"\\])*)"/i)?.[1]?.replace(/\\"/g, '"') ??
        html.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"\s*,\s*"epid"/i)?.[1]?.replace(/\\"/g, '"') ??
        null;

    const brand =
        parseIdentifier(html, productSpecs, ['brand', 'Brand']) ??
        html.match(/"brand"\s*:\s*"((?:\\.|[^"\\])*)"/i)?.[1]?.replace(/\\"/g, '"') ??
        null;

    const model =
        parseIdentifier(html, productSpecs, ['model', 'Model']) ??
        html.match(/"model"\s*:\s*"((?:\\.|[^"\\])*)"/i)?.[1]?.replace(/\\"/g, '"') ??
        null;

    const mpn = parseIdentifier(html, productSpecs, ['mpn', 'MPN', 'Manufacturer Part Number']);
    const upc = parseIdentifier(html, productSpecs, ['upc', 'UPC', 'Universal Product Code']);

    const aggregateRating =
        parseRating(html.match(/"aggregateRating"\s*:\s*\{[^}]*"ratingValue"\s*:\s*([\d.]+)/i)?.[1]) ??
        parseRating(html.match(/"averageStarRating"\s*:\s*([\d.]+)/i)?.[1]) ??
        parseRating(html.match(/"ratingValue"\s*:\s*([\d.]+)/i)?.[1]);

    const reviewCount =
        parseReviewCount(html.match(/"aggregateRating"\s*:\s*\{[^}]*"reviewCount"\s*:\s*(\d+)/i)?.[1]) ??
        parseReviewCount(html.match(/"reviewCount"\s*:\s*(\d+)/i)?.[1]);

    return {
        featureType: 'catalog_product',
        country,
        scrapedAt: nowIso(),
        url,
        epid,
        title,
        brand,
        model,
        mpn,
        upc,
        images: extractCatalogImages(html, $),
        aggregateRating,
        reviewCount,
        priceRange: parsePriceRange(html, $),
        listingCount: parseListingCount(html, $),
        productSpecs,
        category: parseCategory(html, $),
    };
}

export function resolveCatalogFetchCountry(
    target: CatalogTarget,
    defaultCountry: EbayCountryCode,
): EbayCountryCode {
    if (target.url) {
        return detectCountryFromUrl(target.url) ?? defaultCountry;
    }
    return defaultCountry;
}
