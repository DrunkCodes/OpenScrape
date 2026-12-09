/**
 * Turn collected pages into clean business rows. Pure functions: no network, no
 * logging, and no source payloads are ever attached to a record.
 */
import * as cheerio from 'cheerio';
import type { BusinessRecord, ReviewRecord } from '../types.js';
import { extractBusinessId, listingPath, profileUrl } from './slugs.js';

function clean(value: unknown): string {
    return String(value ?? '')
        .replace(/\s+/g, ' ')
        .replace(/\u00a0/g, ' ')
        .trim();
}

/**
 * Normalize UK numbers to +44 form. Only UK-format numbers are accepted: an
 * international +44/0044 form or a national form starting with 0.
 */
export function normalizeUkPhone(raw: string): string | undefined {
    const s = clean(raw);
    if (!s) return undefined;
    const digits = s.replace(/\D/g, '');
    if (!digits) return undefined;

    let national: string;
    if (s.startsWith('+44')) national = digits.startsWith('44') ? digits.slice(2) : digits;
    else if (digits.startsWith('0044')) national = digits.slice(4);
    else if (digits.startsWith('44') && digits.length >= 12) national = digits.slice(2);
    else if (digits.startsWith('0')) national = digits.slice(1);
    else return undefined;

    // UK national numbers: 9 digits (e.g. 0117 496 0123) or 10 (e.g. 07453 348767).
    if (!/^[1-9]\d{8,9}$/.test(national)) return undefined;
    return `+44${national}`;
}

function stripBullet(value: unknown): string {
    return clean(value).replace(/^[\u2022\u00b7\u25cf\u25aa\u2023*\-\u2013\u2014\s]+/, '').trim();
}

function toNumber(value: unknown): number | undefined {
    const n = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : undefined;
}

const POSTCODE = /\b([A-Z]{1,2}\d{1,2}[A-Z]?)\s*(\d[A-Z]{2})\b/i;

/** Split a listing's address line into its locality parts. */
export function parseAddress(raw: string): {
    address?: string;
    streetAddress?: string;
    town?: string;
    postcode?: string;
    areaServed?: string;
} {
    let text = clean(raw).replace(/^[\d.]+\s*(mi|yds|miles|yards)\s*\|\s*/i, '').trim();
    if (!text) return {};

    // "We serve Bristol" style service-area listings.
    const served = text.match(/^(?:we\s+serve|serving)\s+(.+)$/i);
    if (served) return { areaServed: clean(served[1]) };

    const out: { address?: string; streetAddress?: string; town?: string; postcode?: string } = { address: text };

    const pc = text.match(POSTCODE);
    if (pc) out.postcode = `${pc[1].toUpperCase()} ${pc[2].toUpperCase()}`;

    const parts = text.split(',').map((p) => clean(p)).filter(Boolean);
    if (parts.length >= 2) {
        out.streetAddress = parts[0];
        const townCandidate = pc ? parts[parts.length - 2] : parts[parts.length - 1];
        out.town = clean(townCandidate).replace(POSTCODE, '').replace(/,\s*$/, '').trim() || undefined;
    } else if (parts.length === 1) {
        out.streetAddress = clean(parts[0].replace(POSTCODE, '')).replace(/,\s*$/, '').trim() || undefined;
    }

    return out;
}

/** Rows wrapped in a JS config object the site embeds (safe to read, never exported). */
function readYellData(html: string, key: string): string | undefined {
    const m = html.match(new RegExp(`YELLDATA\\['${key}'\\]\\s*=\\s*(\\[[\\s\\S]*?\\]|"[^"]*"|'[^']*'|\\d+)`, 'i'));
    return m?.[1];
}

/** Result count for a search page, e.g. "476 results". */
export function parseResultCount(html: string): number | undefined {
    const raw = readYellData(html, 'resultCount');
    if (!raw) return undefined;
    const m = raw.match(/([\d,]+)/);
    return m ? toNumber(m[1].replace(/,/g, '')) : undefined;
}

interface ListingMeta {
    keyword?: string;
    location?: string;
    taskIndex?: number;
    taskLabel?: string;
}

function isExternalYell(href: string): boolean {
    return /^https?:\/\//i.test(href) && !/yell\.com/i.test(href);
}

/**
 * Parse a search results page into business rows.
 * @param html Collected page
 * @param meta Traceability for the originating search task
 */
export function parseSearchListing(html: string, meta: ListingMeta): BusinessRecord[] {
    const $ = cheerio.load(html);
    const byId = new Map<string, BusinessRecord>();
    let position = 0;

    $('article.businessCapsule, .businessCapsule').each((_, el) => {
        const $card = $(el);
        // Cards can nest; only treat the top-most capsule as a row.
        if ($card.parents('.businessCapsule').length) return;

        const rawUrl =
            clean($card.find('meta[itemprop="url"]').attr('content')) ||
            clean($card.find('a.businessCapsule--title').attr('href')) ||
            '';
        const path = listingPath(rawUrl) || listingPath($card.find('meta[itemprop="hasMap"]').attr('content') || '');
        if (!path || byId.has(path)) return;

        const businessId = extractBusinessId(rawUrl) ?? extractBusinessId(`/biz/${path}`);
        const name = clean($card.find('.businessCapsule--name').text());
        if (!name) return;

        const category = clean($card.find('.businessCapsule--classification').text()) || undefined;
        const strapline = clean($card.find('.businessCapsule--strapline').text()) || undefined;

        const phones: string[] = [];
        const phoneLabels: string[] = [];
        $card.find('.business--telephoneContent').each((_, t) => {
            const phone = normalizeUkPhone(clean($(t).find('.business--telephoneNumber').text()));
            if (phone && !phones.includes(phone)) {
                phones.push(phone);
                const label = clean($(t).find('.business--telephonePrefix').text());
                if (label) phoneLabels.push(label);
            }
        });

        // Rating + review count from the star block. An unrated listing shows a
        // 0.0/0 pair, which is not a real rating — drop it.
        let rating: number | undefined;
        let reviewCount: number | undefined;
        const $rating = $card.find('.businessCapsule--ratings');
        if ($rating.length && !$rating.find('.businessCapsule--noRatingsTxt').length) {
            const average = toNumber($rating.find('.starRating--average').text());
            if (average != null && average > 0) rating = average;
            const title = $rating.find('.starRating').attr('title') || '';
            const fromTitle = title.match(/([\d.]+)\s*out of 5 stars from ([\d,]+)/i);
            if (fromTitle) {
                const parsed = toNumber(fromTitle[1]);
                if (parsed != null && parsed > 0) rating = parsed;
                reviewCount = toNumber(fromTitle[2].replace(/,/g, ''));
            }
            const total = $rating.find('.starRating--total').text().match(/([\d,]+)/);
            if (total) reviewCount = toNumber(total[1].replace(/,/g, '')) ?? reviewCount;
        }
        if (reviewCount != null && reviewCount <= 0) reviewCount = undefined;
        if (rating != null && rating <= 0) rating = undefined;

        const addressInfo = parseAddress(clean($card.find('.businessCapsule--address').text()));

        const services = $card
            .find('.businessCapsule--servicesItem')
            .map((_, s) => stripBullet($(s).text()))
            .get()
            .filter(Boolean)
            .slice(0, 40);

        const photos = $card
            .find('meta[itemprop="image"]')
            .map((_, m) => clean($(m).attr('content')))
            .get()
            .filter(Boolean)
            .slice(0, 10);

        const imageUrl =
            clean($card.find('meta[itemprop="logo image"]').attr('content')) ||
            clean($card.find('.businessCapsule--logo img').first().attr('src')) ||
            clean($card.find('img').first().attr('src')) ||
            undefined;

        const websiteLink = $card
            .find('a.businessCapsule--websiteLink, a')
            .filter((_, a) => /^website$/i.test(clean($(a).text())) || /^website$/i.test(clean($(a).find('.dsButton__label').text())))
            .first()
            .attr('href');
        const website = websiteLink && isExternalYell(websiteLink) ? websiteLink : undefined;

        const sponsored = $card.find('.businessCapsule--sponsored').length > 0 || undefined;
        const tenure = clean($card.find('.business--tenure').text());
        const yearsWithYell = tenure.match(/([\d.]+\+?)\s*Years with Yell/i)?.[1];

        position += 1;
        const record: BusinessRecord = {
            type: 'business',
            featureType: 'search',
            platform: 'yell',
            name,
            profileUrl: profileUrl(path),
            businessId,
            phone: phones[0],
            phones: phones.length ? phones : undefined,
            phoneLabels: phoneLabels.length ? phoneLabels : undefined,
            strapline,
            primaryCategory: category,
            categories: category ? [category] : undefined,
            services: services.length ? services : undefined,
            rating,
            ratingScale: rating != null ? 5 : undefined,
            reviewCount,
            ...addressInfo,
            location: addressInfo.town ?? addressInfo.areaServed ?? meta.location,
            imageUrl,
            photos: photos.length ? photos : undefined,
            website,
            sponsored: sponsored ? true : undefined,
            yearsWithYell: yearsWithYell ? `${yearsWithYell}`.replace(/\+$/, '') + (yearsWithYell.endsWith('+') ? '+' : '') : undefined,
            businessDetails: false,
            contactDiscovery: false,
            searchKeywords: meta.keyword,
            searchLocation: meta.location,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: meta.taskLabel,
            position,
            scrapedAt: new Date().toISOString(),
        };
        if (!byId.has(path)) byId.set(path, record);
    });

    return [...byId.values()];
}

/**
 * Enrich a row from its business listing page: overview, address, phones,
 * website, categories, services, opening hours, rating and recent reviews.
 */
export function parseBusinessPage(
    html: string,
    base: BusinessRecord,
    options: { maxReviews?: number } = {},
): Partial<BusinessRecord> {
    const out: Partial<BusinessRecord> = { businessDetails: true };
    const maxReviews = Math.max(0, options.maxReviews ?? 3);
    const $ = cheerio.load(html);

    const name = clean($('h1[itemprop="name"]').first().text()) || clean($('.businessCard--businessName').first().text());
    if (name) out.name = name;

    const phones: string[] = [];
    const phoneLabels: string[] = [];
    $('.business--telephoneContent').each((_, t) => {
        const phone = normalizeUkPhone(clean($(t).find('.business--telephoneNumber').text()));
        if (phone && !phones.includes(phone)) {
            phones.push(phone);
            const label = clean($(t).find('.business--telephonePrefix').text());
            if (label) phoneLabels.push(label);
        }
    });
    $('[itemprop="telephone"]').each((_, t) => {
        const phone = normalizeUkPhone(clean($(t).attr('content') || $(t).text()));
        if (phone && !phones.includes(phone)) phones.push(phone);
    });
    if (phones.length) {
        out.phones = phones;
        out.phone = phones[0];
        if (phoneLabels.length) out.phoneLabels = phoneLabels;
    }

    const website = clean($('a[itemprop="url"]').first().attr('href'));
    if (website && isExternalYell(website)) out.website = website;

    const streetAddress = clean($('[itemprop="streetAddress"]').first().attr('content') || $('[itemprop="streetAddress"]').first().text());
    const postalCode = clean($('[itemprop="postalCode"]').first().attr('content') || $('[itemprop="postalCode"]').first().text());
    const addressText = clean($('[itemprop="address"]').first().text());
    if (addressText) out.address = addressText.replace(/^[\d.]+\s*(mi|yds|miles|yards)\s*\|\s*/i, '').trim();
    if (streetAddress) out.streetAddress = streetAddress;
    if (postalCode) out.postcode = postalCode.toUpperCase();

    const locality = clean($('[itemprop="addressLocality"]').first().attr('content') || $('[itemprop="addressLocality"]').first().text());
    if (locality) out.town = locality;
    if (siteTitleTown($)) out.town = out.town ?? siteTitleTown($);

    const latitude = toNumber($('[itemprop="latitude"]').first().attr('content'));
    const longitude = toNumber($('[itemprop="longitude"]').first().attr('content'));
    if (latitude != null) out.latitude = latitude;
    if (longitude != null) out.longitude = longitude;

    const rating = toNumber($('[itemprop="ratingValue"]').first().attr('content') || $('[itemprop="ratingValue"]').first().text());
    if (rating != null && rating > 0) {
        out.rating = rating;
        out.ratingScale = 5;
    }
    const reviewCount = toNumber($('[itemprop="reviewCount"]').first().attr('content') || $('[itemprop="reviewCount"]').first().text());
    if (reviewCount != null && reviewCount > 0) out.reviewCount = reviewCount;

    // Category from the breadcrumb.
    const categories = $('.businessContent--breadcrumbs a, [itemprop="itemListElement"] [itemprop="name"]')
        .map((_, a) => clean($(a).text()))
        .get()
        .filter((c) => c && !/^home$/i.test(c) && !/yell/i.test(c))
        .slice(0, 6);
    if (categories.length) {
        out.categories = categories;
        out.primaryCategory = categories[0];
    }

    // Overview text.
    const aboutHeading = $('.businessContent--heading').filter((_, h) => /business overview/i.test($(h).text())).first();
    let description = clean($('.business--aboutUs').first().text());
    if (!description && aboutHeading.length) {
        description = clean(aboutHeading.nextAll().slice(0, 3).text());
    }
    if (description) out.description = description.slice(0, 4_000);

    // Products & services, when published.
    const services: string[] = [];
    $('h2,h3').filter((_, h) => /products\s*&\s*services|services & skills|products and services/i.test($(h).text())).each((_, h) => {
        $(h)
            .nextAll('ul,div')
            .slice(0, 2)
            .find('li')
            .each((_, s) => {
                const t = stripBullet($(s).text());
                if (t && t.length < 60 && !services.includes(t)) services.push(t);
            });
    });
    if (services.length) out.services = services.slice(0, 40);

    // Opening hours.
    const openingHours = $('.openingHours--day')
        .map((_, d) => clean($(d).text()))
        .get()
        .filter(Boolean)
        .slice(0, 14);
    if (openingHours.length) out.openingHours = openingHours;

    // Reviews.
    if (maxReviews > 0) {
        const reviews: ReviewRecord[] = [];
        $('.review').each((_, el) => {
            const $r = $(el);
            const author =
                clean($r.find('.review--name a').first().text()) ||
                clean($r.find('[itemprop="author"] [itemprop="name"]').attr('content'));
            const date = clean($r.find('.review--date').attr('datetime')) || clean($r.find('.review--date').text());
            const title = clean($r.find('.review--title').text());
            const reviewRating = toNumber($r.find('.review--stars .starRating--value').text());
            const body = clean($r.find('.review--content').first().text());
            const review: ReviewRecord = {};
            if (author) review.author = author;
            if (date) review.date = date.slice(0, 40);
            if (title) review.title = title.slice(0, 200);
            if (reviewRating != null) review.rating = reviewRating;
            if (body) review.body = body.slice(0, 1_200);
            if (Object.keys(review).length) reviews.push(review);
        });
        if (reviews.length) out.reviews = reviews.slice(0, maxReviews);
    }

    if (!out.location) out.location = out.town ?? out.postcode ?? base.location ?? base.town;

    return out;
}

function siteTitleTown($: ReturnType<typeof cheerio.load>): string | undefined {
    const crumb = $('.businessContent--breadcrumbs a')
        .map((_, a) => clean($(a).text()))
        .get()
        .filter((c) => c && !/^home$/i.test(c) && !/yell/i.test(c));
    return crumb.length >= 2 ? crumb[1] : crumb[0];
}

/** Merge parsed values onto a row without dropping existing data. */
export function mergeBusiness(base: BusinessRecord, extra: Partial<BusinessRecord>): BusinessRecord {
    const out: BusinessRecord = { ...base };
    for (const [key, value] of Object.entries(extra)) {
        if (value === undefined || value === null || value === '') continue;
        const isEmptyArray =
            Array.isArray((out as Record<string, unknown>)[key]) &&
            ((out as Record<string, unknown>)[key] as unknown[]).length === 0;
        if (
            (out as Record<string, unknown>)[key] === undefined ||
            (out as Record<string, unknown>)[key] === null ||
            (out as Record<string, unknown>)[key] === '' ||
            isEmptyArray ||
            key === 'name' ||
            key === 'rating' ||
            key === 'reviewCount' ||
            key === 'businessDetails' ||
            key === 'contactDiscovery' ||
            key === 'primaryCategory'
        ) {
            (out as Record<string, unknown>)[key] = value;
        }
    }
    out.scrapedAt = new Date().toISOString();
    return out;
}

export { clean as cleanText };
