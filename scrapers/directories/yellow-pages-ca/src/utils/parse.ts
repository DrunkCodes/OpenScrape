/**
 * Document parsers for the Yellow Pages Canada directory.
 *
 * Two entry points:
 *  - `parseSearchPage` — every business card on a results page, plus how many
 *    results the directory reports for that search.
 *  - `parseBusinessPage` — one complete business record, including public
 *    reviews when the page carries them.
 *
 * Parsers are defensive: a missing block yields an empty value, never a throw.
 */
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type { GeoPoint, OpeningHoursEntry } from '../types.js';
import { extractListingId, resolveRedirectTarget, socialPlatformFor } from './slugs.js';

export interface ReviewItem {
    rating: number | null;
    date: string | null;
    author: string | null;
    text: string | null;
    reviewId: string | null;
}

export interface BusinessCard {
    name: string;
    listingId: string | null;
    listingUrl: string | null;
    phone: string | null;
    phones: string[];
    website: string | null;
    street: string | null;
    city: string | null;
    province: string | null;
    postalCode: string | null;
    categories: string[];
    services: string[];
    description: string | null;
    imageUrl: string | null;
    rating: number | null;
    reviewCount: number | null;
    sponsored: boolean;
    hoursStatus: string | null;
    geo: GeoPoint | null;
}

export interface ParsedSearchPage {
    businesses: BusinessCard[];
    totalAvailable: number | null;
    hasNextPage: boolean;
}

export interface BusinessProfile {
    name: string;
    listingId: string | null;
    listingUrl: string | null;
    phone: string | null;
    phones: string[];
    website: string | null;
    socials: Record<string, string>;
    street: string | null;
    city: string | null;
    province: string | null;
    postalCode: string | null;
    geo: GeoPoint | null;
    rating: number | null;
    reviewCount: number | null;
    categories: string[];
    services: string[];
    specialties: string[];
    brandsCarried: string[];
    languages: string[];
    paymentAccepted: string[];
    openingHours: OpeningHoursEntry[];
    description: string | null;
    imageUrl: string | null;
    reviews: ReviewItem[];
    reviewsAvailable: number | null;
}

const clean = (value: string | undefined | null): string => String(value ?? '').replace(/\s+/g, ' ').trim();

function toNumber(value: string | undefined | null): number | null {
    const match = String(value ?? '').match(/-?\d+(\.\d+)?/);
    if (!match) return null;
    const parsed = Number.parseFloat(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
}

/** `rating5` / `rating 4.5` / `4.5 out of 5` → 5 / 4.5 / 4.5 */
function parseRating(value: string | undefined | null): number | null {
    if (!value) return null;
    return toNumber(value.replace(/rating/i, ''));
}

/** Absolute directory URL from a relative link on the directory itself. */
function absolute(href: string): string | null {
    const raw = String(href ?? '').trim();
    if (!raw) return null;
    try {
        return new URL(raw, 'https://www.yellowpages.ca').toString();
    } catch {
        return null;
    }
}

/** Website / social links the directory passes through its own redirect. */
function collectWebsiteAndSocials(
    $: cheerio.CheerioAPI,
    scope: cheerio.Cheerio<Element>,
): { website: string | null; socials: Record<string, string> } {
    const socials: Record<string, string> = {};
    let website: string | null = null;

    scope.find('a[href*="redirect="]').each((_, el) => {
        const target = resolveRedirectTarget($(el).attr('href') ?? '');
        if (!target) return;
        const platform = socialPlatformFor(target);
        if (platform) {
            socials[platform] ??= target;
            return;
        }
        if (!website && /^https?:/i.test(target)) website = target;
    });

    return { website, socials };
}

/** Geo coordinates from the page's structured metadata, keyed by business id. */
function geoIndexFromMetadata($: cheerio.CheerioAPI): Map<string, GeoPoint> {
    const index = new Map<string, GeoPoint>();
    $('script[type="application/ld+json"]').each((_, el) => {
        let parsed: unknown;
        try {
            parsed = JSON.parse($(el).text() || '{}');
        } catch {
            return;
        }
        const graph = (parsed as { '@graph'?: unknown[] })['@graph'];
        const nodes = Array.isArray(graph) ? graph : [parsed];
        for (const node of nodes) {
            const list = (node as { itemListElement?: unknown[] }).itemListElement;
            if (!Array.isArray(list)) continue;
            for (const entry of list) {
                const item = (entry as { item?: Record<string, unknown> }).item;
                const geo = item?.geo as { latitude?: number; longitude?: number } | undefined;
                const url = item?.url as string | undefined;
                if (!geo || !url) continue;
                const id = extractListingId(url);
                if (!id) continue;
                if (typeof geo.latitude === 'number' && typeof geo.longitude === 'number') {
                    index.set(id, { lat: geo.latitude, lng: geo.longitude });
                }
            }
        }
    });
    return index;
}

/** A structured-metadata image can be a plain string or an object with a url. */
function imageUrlFromNode(node: Record<string, unknown> | null): string | null {
    const image = node?.image;
    if (typeof image === 'string') return clean(image) || null;
    if (Array.isArray(image)) {
        for (const entry of image) {
            const value = typeof entry === 'string' ? entry : clean((entry as { url?: string })?.url);
            if (value) return value;
        }
        return null;
    }
    const url = clean((image as { url?: string } | undefined)?.url);
    return url || null;
}

/** First structured-data node on the page (business detail metadata). */
function firstGraphNode($: cheerio.CheerioAPI): Record<string, unknown> | null {
    let out: Record<string, unknown> | null = null;
    $('script[type="application/ld+json"]').each((_, el) => {
        if (out) return;
        let parsed: unknown;
        try {
            parsed = JSON.parse($(el).text() || '{}');
        } catch {
            return;
        }
        const graph = (parsed as { '@graph'?: unknown[] })['@graph'];
        const node = Array.isArray(graph) ? graph[0] : parsed;
        if (node && typeof node === 'object') out = node as Record<string, unknown>;
    });
    return out;
}

function parseSearchCards($: cheerio.CheerioAPI, geoIndex: Map<string, GeoPoint>): BusinessCard[] {
    const cards: BusinessCard[] = [];

    $('div.listing').each((_, el) => {
        const card = $(el);
        const link = card.find('.listing__name--link').first();
        const name = clean(link.text());
        if (!name) return;

        const href = link.attr('href') ?? '';
        const listingId = extractListingId(href);
        const phoneAttr = clean(card.find('[data-phone]').first().attr('data-phone')) || null;
        const phone =
            phoneAttr ?? (clean(card.find('.mlr__item--phone .mlr__submenu__item').first().text()) || null);
        const { website } = collectWebsiteAndSocials($, card);
        const reviewTitle = card.find('.listing__ratings__count').first().attr('title') ?? '';
        const reviewCount = toNumber(reviewTitle.match(/([\d,]+)\s*rating/i)?.[1] ?? reviewTitle) ?? null;
        const servicesRaw = clean(card.find('.listing__captext').first().text());

        cards.push({
            name,
            listingId,
            listingUrl: absolute(href.split('?')[0]),
            phone,
            phones: phone ? [phone] : [],
            website,
            street: clean(card.find('[itemprop="streetAddress"]').first().text()) || null,
            city: clean(card.find('[itemprop="addressLocality"]').first().text()) || null,
            province: clean(card.find('[itemprop="addressRegion"]').first().text()) || null,
            postalCode: clean(card.find('[itemprop="postalCode"]').first().text()) || null,
            categories: card
                .find('.listing__headings a')
                .map((__, a) => clean($(a).text()))
                .get()
                .filter(Boolean),
            services: servicesRaw
                ? servicesRaw
                      .split(',')
                      .map((s) => clean(s))
                      .filter(Boolean)
                      .slice(0, 40)
                : [],
            description: clean(card.find('.listing__details__teaser').first().text()).slice(0, 600) || null,
            imageUrl: absolute(card.find('.jsMerchantLogo').first().attr('src') ?? ''),
            rating: parseRating(card.find('.ypStars').first().attr('data-rating') ?? card.find('.ypStars').first().attr('aria-label')),
            reviewCount,
            sponsored: card.hasClass('placement') || card.find('.listing__placement').length > 0,
            hoursStatus: clean(card.find('.merchant__status-text').first().text()) || null,
            geo: listingId ? (geoIndex.get(listingId) ?? null) : null,
        });
    });

    return cards;
}

export function parseSearchPage(html: string): ParsedSearchPage {
    const $ = cheerio.load(html);
    const geoIndex = geoIndexFromMetadata($);
    const businesses = parseSearchCards($, geoIndex);

    const countText = clean($('.resultCount').first().text());
    const totalAvailable = toNumber(countText.match(/([\d,]+)/)?.[1]?.replace(/,/g, '') ?? countText);

    const hasNextPage = $('a.pageButton')
        .toArray()
        .some((el) => /\/search\/si\//i.test($(el).attr('href') ?? ''));

    return { businesses, totalAvailable, hasNextPage };
}

/** Group consecutive days that share the same opening window. */
function groupHours(rows: Array<{ day: string; opens: string | null; closes: string | null }>): OpeningHoursEntry[] {
    const out: OpeningHoursEntry[] = [];
    for (const row of rows) {
        if (!row.day) continue;
        const last = out[out.length - 1];
        if (last && last.opens === row.opens && last.closes === row.closes) {
            last.days.push(row.day);
            continue;
        }
        out.push({ days: [row.day], opens: row.opens, closes: row.closes });
    }
    return out;
}

function parseHoursTable($: cheerio.CheerioAPI): OpeningHoursEntry[] {
    const rows: Array<{ day: string; opens: string | null; closes: string | null }> = [];

    $('.module--openhours tr').each((_, el) => {
        const row = $(el);
        const day = clean(row.find('th').first().text());
        const window = clean(row.find('td time').first().text() || row.find('td').first().text());
        if (!day || /verify with merchant/i.test(day)) return;
        if (!window) return;
        if (/closed/i.test(window) && !/-/.test(window)) {
            rows.push({ day, opens: null, closes: null });
            return;
        }
        const [opens, closes] = window.split(/\s*[-–]\s*/);
        rows.push({
            day,
            opens: clean(opens) || null,
            closes: clean(closes) || null,
        });
    });

    return groupHours(rows);
}

function parseHoursFromMetadata(node: Record<string, unknown> | null): OpeningHoursEntry[] {
    const spec = node?.openingHoursSpecification as
        | Array<{ dayOfWeek?: string[] | string; opens?: string; closes?: string }>
        | undefined;
    if (!Array.isArray(spec)) return [];
    const rows: Array<{ day: string; opens: string | null; closes: string | null }> = [];
    for (const entry of spec) {
        const days = Array.isArray(entry.dayOfWeek) ? entry.dayOfWeek : entry.dayOfWeek ? [entry.dayOfWeek] : [];
        for (const day of days) {
            rows.push({ day: clean(day), opens: clean(entry.opens) || null, closes: clean(entry.closes) || null });
        }
    }
    return groupHours(rows);
}

/** `business__details` blocks: heading + its list of values. */
function parseDetailSections($: cheerio.CheerioAPI): Map<string, string[]> {
    const sections = new Map<string, string[]>();
    $('.business__details').each((_, el) => {
        const block = $(el);
        const heading = clean(block.find('h2, h3').first().text()).replace(/[:*].*$/, '').trim();
        if (!heading) return;
        const values = block
            .find('li')
            .filter((__, li) => !$(li).hasClass('btn-more') && !$(li).hasClass('btn-less'))
            .map((__, li) => clean($(li).text()).replace(/,$/, ''))
            .get()
            .filter((value) => value && !/^(more|less)\.?\.\.?$/i.test(value));
        if (values.length) sections.set(heading.toLowerCase(), [...new Set(values)]);
    });
    return sections;
}

/** Canonical categories from the Categories block (drops the "in <place>" variants). */
function parseCategories($: cheerio.CheerioAPI): string[] {
    const out: string[] = [];
    $('.business__details--inline').each((_, el) => {
        const block = $(el);
        const heading = clean(block.find('h3, h2').first().text());
        if (!/^categories$/i.test(heading)) return;
        block.find('a[title]').each((__, a) => {
            const title = clean($(a).attr('title'));
            if (!title || /\bin\b/i.test(title)) return;
            if (!out.includes(title)) out.push(title);
        });
    });
    return out.slice(0, 20);
}

export function parseBusinessPage(html: string, fallbackUrl: string): BusinessProfile {
    const $ = cheerio.load(html);
    const node = firstGraphNode($);
    const metaDescription = clean($('meta[name="description"]').attr('content'));

    const street = clean($('[itemprop="streetAddress"]').first().text()) || null;
    const city = clean($('[itemprop="addressLocality"]').first().text()) || null;
    const province = clean($('[itemprop="addressRegion"]').first().text()) || null;
    const postalCode = clean($('[itemprop="postalCode"]').first().text()) || null;

    const geoNode = node?.geo as { latitude?: number; longitude?: number } | undefined;
    const geo: GeoPoint | null =
        typeof geoNode?.latitude === 'number' && typeof geoNode?.longitude === 'number'
            ? { lat: geoNode.latitude, lng: geoNode.longitude }
            : null;

    // Contact details live in the page's contact block; the structured
    // metadata carries the telephone number when the block is absent.
    const contactScope = $('.mlr--merchant').length ? $('.mlr--merchant') : $('body');
    const { website, socials } = collectWebsiteAndSocials($, contactScope);
    const phonesFromBlock = contactScope
        .find('.mlr__item--phone .mlr__sub-text')
        .map((_, el) => clean($(el).text()))
        .get()
        .filter((value) => value && /\d/.test(value));
    const phone = phonesFromBlock[0] ?? clean(node?.telephone as string) ?? null;

    const servicesFromMetadata = (
        (node?.hasOfferCatalog as { itemListElement?: Array<{ name?: string }> } | undefined)?.itemListElement ?? []
    )
        .map((s) => clean(s.name))
        .filter(Boolean);

    const sections = parseDetailSections($);
    const hoursFromTable = parseHoursTable($);
    const payment = $('.payment_method_list li[title]')
        .map((_, el) => clean($(el).attr('title')))
        .get()
        .filter(Boolean);

    const reviews: ReviewItem[] = [];
    $('.jsReviewItemBlock').each((_, el) => {
        const block = $(el);
        const text = clean(block.find('[itemprop="reviewBody"]').first().text());
        const author = clean(block.find('[itemprop="author"]').first().text());
        const date = clean(block.find('[itemprop="datePublished"]').first().text());
        const ratingValue =
            parseRating(block.find('meta[itemprop="ratingValue"]').first().attr('content')) ??
            parseRating(block.find('.ypStars').first().attr('data-rating'));
        if (!text && !author) return;
        reviews.push({
            rating: ratingValue,
            date: date || null,
            author: author || null,
            text: text || null,
            reviewId: clean(block.attr('data-reviewid')) || null,
        });
    });

    const url = fallbackUrl.split('?')[0];

    return {
        name: clean($('h1').first().text()) || clean(node?.name as string) || 'Unknown',
        listingId: extractListingId(url),
        listingUrl: url,
        phone,
        phones: [...new Set(phonesFromBlock.length ? phonesFromBlock : phone ? [phone] : [])],
        website,
        socials,
        street,
        city,
        province,
        postalCode,
        geo,
        rating:
            parseRating($('meta[itemprop="ratingValue"]').first().attr('content')) ??
            parseRating($('.merchant__rating').first().text()),
        reviewCount: toNumber($('meta[itemprop="ratingCount"]').first().attr('content')),
        categories: parseCategories($),
        services: servicesFromMetadata.length ? servicesFromMetadata : (sections.get('products and services') ?? []),
        specialties: sections.get('specialties') ?? [],
        brandsCarried: sections.get('brands carried') ?? [],
        languages: sections.get('languages spoken') ?? [],
        paymentAccepted: payment,
        openingHours: hoursFromTable.length ? hoursFromTable : parseHoursFromMetadata(node),
        description: clean($('[itemprop="description"]').first().text()).slice(0, 1200) || metaDescription || null,
        imageUrl:
            absolute($('meta[property="og:image"]').attr('content') ?? '') ??
            imageUrlFromNode(node) ??
            absolute($('.jsMerchantLogo').first().attr('src') ?? ''),

        reviews,
        reviewsAvailable: toNumber(clean($('.jsReviewCountRefreshed').first().text()).match(/(\d+)\s*reviews?/i)?.[1] ?? null),
    };
}
