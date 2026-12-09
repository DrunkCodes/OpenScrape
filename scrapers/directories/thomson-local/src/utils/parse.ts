/**
 * Turn collected pages into clean business rows. Pure functions: no network,
 * no logging, and no source payloads are ever attached to a record.
 */
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type { BusinessRecord, ReviewRecord } from '../types.js';
import { extractBusinessId } from './slugs.js';

const BASE = 'https://www.thomsonlocal.com';

function clean(value: unknown): string {
    return String(value ?? '')
        .replace(/\s+/g, ' ')
        .replace(/ /g, ' ')
        .trim();
}

function toNumber(value: unknown): number | undefined {
    const n = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : undefined;
}

const POSTCODE = /\b([A-Z]{1,2}\d{1,2}[A-Z]?)\s*(\d[A-Z]{2})\b/i;

/** Normalize a UK phone to +44 form; returns the raw digits when not UK-shaped. */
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
    else return clean(raw) || undefined;

    if (!/^[1-9]\d{8,9}$/.test(national)) return clean(raw) || undefined;
    return `+44${national}`;
}

function absUrl(href: string | undefined): string | undefined {
    if (!href) return undefined;
    const h = href.trim();
    if (!h || h.startsWith('#') || h.startsWith('javascript:')) return undefined;
    try {
        return new URL(h, BASE).toString();
    } catch {
        return undefined;
    }
}

function domainOf(url: string | undefined): string | undefined {
    if (!url) return undefined;
    try {
        return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
        return undefined;
    }
}

interface ListingMeta {
    keyword?: string;
    location?: string;
    taskIndex?: number;
    taskLabel?: string;
}

/** Result count for a search page, e.g. "241 Results found". */
export function parseResultCount(html: string): number | undefined {
    const m = html.match(/([\d,]+)\s+results?\s+found/i);
    return m ? toNumber(m[1].replace(/,/g, '')) : undefined;
}

function parseAddressBits($card: cheerio.Cheerio<Element>): {
    address?: string;
    streetAddress?: string;
    town?: string;
    postcode?: string;
} {
    const street = clean($card.find('[itemprop="streetAddress"]').first().text());
    const town = clean($card.find('[itemprop="addressLocality"]').first().text());
    const postcodeRaw = clean($card.find('[itemprop="postalCode"]').first().text());
    const postcode = postcodeRaw ? postcodeRaw.replace(POSTCODE, (_, a: string, b: string) => `${a.toUpperCase()} ${b.toUpperCase()}`) : undefined;

    const parts = [street, town, postcode].filter(Boolean);
    if (!parts.length) {
        const fallback = clean($card.find('.address[itemprop="address"]').first().text());
        return fallback ? { address: fallback } : {};
    }
    return {
        address: parts.join(', '),
        streetAddress: street || undefined,
        town: town || undefined,
        postcode: postcode || undefined,
    };
}

/**
 * Parse a search results page into business rows.
 */
export function parseSearchListing(html: string, meta: ListingMeta): BusinessRecord[] {
    const $ = cheerio.load(html);
    const out: BusinessRecord[] = [];
    let position = 0;

    $('li.listing, .listing').each((_, el) => {
        const $card = $(el);
        // Cards can nest; only treat the top-most listing as a row.
        if ($card.parents('li.listing, .listing').length) return;

        const name = clean($card.find('h2.businessName').first().text());
        if (!name) return;

        const moreInfoHref = $card.find('a.name').first().attr('href')
            || $card.find('.infoLink a').first().attr('href');
        const profileUrl = absUrl(moreInfoHref);
        if (!profileUrl) return;

        position += 1;
        const businessId = extractBusinessId(profileUrl);

        const telHref = $card.find('a[href^="tel:"]').first().attr('href');
        const rawPhone = telHref ? telHref.replace(/^tel:/i, '') : clean($card.find('.phoneCont').first().text());
        const phone = rawPhone ? normalizeUkPhone(rawPhone) : undefined;

        const websiteHref = $card.find('.website a[href^="http"]').first().attr('href');
        const website = absUrl(websiteHref);
        const addr = parseAddressBits($card);

        const strapline = clean($card.find('.address').first().text()) || undefined;
        const description = clean($card.find('[itemprop="description"]').first().text()) || undefined;
        const listingType = $card.attr('data-listing-type') || undefined;

        const record: BusinessRecord = {
            type: 'business',
            featureType: 'search',
            platform: 'thomsonlocal',
            name,
            profileUrl,
            businessId,
            phone,
            phones: phone ? [phone] : undefined,
            strapline,
            description,
            primaryCategory: meta.keyword,
            categories: meta.keyword ? [meta.keyword] : undefined,
            ...addr,
            location: meta.location,
            website,
            websiteDomain: domainOf(website),
            listingType,
            sponsored: listingType === 'paid' ? true : undefined,
            searchKeywords: meta.keyword,
            searchLocation: meta.location,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: meta.taskLabel,
            position,
            scrapedAt: new Date().toISOString(),
        };
        out.push(record);
    });

    return out;
}

function parseReviews($: cheerio.CheerioAPI, maxReviews: number): { reviews?: ReviewRecord[]; rating?: number; reviewCount?: number } {
    if (maxReviews <= 0) return {};
    const reviews: ReviewRecord[] = [];
    $('[itemprop="review"]').each((_, el) => {
        if (reviews.length >= maxReviews) return;
        const $r = $(el);
        const body = clean($r.find('[itemprop="reviewBody"]').text() || $r.text());
        if (!body) return;
        reviews.push({
            author: clean($r.find('[itemprop="author"]').text()) || undefined,
            rating: toNumber($r.find('[itemprop="ratingValue"]').first().text() || $r.find('[itemprop="ratingValue"]').attr('content')),
            date: clean($r.find('[itemprop="datePublished"]').attr('content') || $r.find('[itemprop="datePublished"]').text()) || undefined,
            title: clean($r.find('[itemprop="name"]').first().text()) || undefined,
            body: body.slice(0, 2000),
        });
    });

    const agg = $('[itemprop="aggregateRating"]').first();
    const rating = toNumber(agg.find('[itemprop="ratingValue"]').first().text() || agg.find('[itemprop="ratingValue"]').attr('content'));
    const reviewCount = toNumber(agg.find('[itemprop="reviewCount"]').first().text() || agg.find('[itemprop="reviewCount"]').attr('content'));

    return {
        reviews: reviews.length ? reviews : undefined,
        rating,
        reviewCount,
    };
}

/**
 * Parse a business profile page and merge it over the base row.
 */
export function parseBusinessPage(
    html: string,
    base: BusinessRecord,
    options: { maxReviews?: number } = {},
): Partial<BusinessRecord> {
    const $ = cheerio.load(html);
    const maxReviews = Math.max(0, Math.min(options.maxReviews ?? 3, 20));
    const out: Partial<BusinessRecord> = {};

    const name = clean($('h1').first().text());
    if (name) out.name = name;

    const description = clean($('[itemprop="description"]').first().text());
    if (description && description !== base.description) out.description = description;

    const street = clean($('[itemprop="streetAddress"]').first().text());
    const town = clean($('[itemprop="addressLocality"]').first().text());
    let postcode = clean($('[itemprop="postalCode"]').first().text());
    if (postcode) {
        postcode = postcode.replace(POSTCODE, (_, a: string, b: string) => `${a.toUpperCase()} ${b.toUpperCase()}`);
        out.postcode = postcode;
    }
    if (street) out.streetAddress = street;
    if (town) out.town = town;
    if (street || town || postcode) {
        out.address = [street || undefined, town || undefined, postcode || undefined].filter(Boolean).join(', ') || base.address;
    }

    const telHref = $('a[href^="tel:"]').first().attr('href');
    if (telHref) {
        const phone = normalizeUkPhone(telHref.replace(/^tel:/i, ''));
        if (phone) {
            out.phone = phone;
            const merged = new Set([...(base.phones ?? []), phone]);
            if (base.phone) merged.add(base.phone);
            out.phones = [...merged];
        }
    }

    const websiteHref = $('a').filter((_, a) => /website/i.test($(a).text())).map((_, a) => $(a).attr('href')).get()
        .find((h) => h && /^https?:\/\//i.test(h) && !/thomsonlocal\.com/i.test(h));
    const website = absUrl(websiteHref);
    if (website) {
        out.website = website;
        out.websiteDomain = domainOf(website);
    }

    // Category trail from the title, e.g. "Lloyd's Plumbing - Plumbers - 07968…"
    const title = clean($('title').text());
    const titleCat = title.split(' - ').map((s) => s.trim()).filter(Boolean)[1];
    if (titleCat && !/^\d/.test(titleCat)) {
        out.primaryCategory = titleCat;
        out.categories = [titleCat];
    }

    const hours: string[] = [];
    $('.openingHours li, .opening-times li, table.hours tr, [itemprop="openingHours"]').each((_, el) => {
        const t = clean($(el).text());
        if (t && t.length < 120) hours.push(t);
    });
    if (hours.length) out.openingHours = [...new Set(hours)].slice(0, 14);

    const lat = toNumber($('[itemprop="latitude"]').attr('content') || $('[itemprop="latitude"]').text());
    const lng = toNumber($('[itemprop="longitude"]').attr('content') || $('[itemprop="longitude"]').text());
    if (lat) out.latitude = lat;
    if (lng) out.longitude = lng;

    const photos = $('img').map((_, img) => absUrl($(img).attr('src'))).get()
        .filter((s): s is string => Boolean(s) && !/sprite|logo|icon|pixel|track|placeholder|blank/i.test(s));
    const uniquePhotos = [...new Set(photos)].slice(0, 10);
    if (uniquePhotos.length) {
        out.photos = uniquePhotos;
        out.imageUrl = uniquePhotos[0];
    }

    const socials: Record<string, string> = {};
    $('a[href^="http"]').each((_, a) => {
        const href = $(a).attr('href') || '';
        // Site chrome (footer/header) links back to the directory itself —
        // only keep links that point at the business's own profiles.
        if (/thomsonlocal\.com/i.test(href)) return;
        if (/facebook\.com/i.test(href)) socials.facebook = href;
        else if (/instagram\.com/i.test(href)) socials.instagram = href;
        else if (/linkedin\.com/i.test(href)) socials.linkedin = href;
        else if (/(twitter|x)\.com/i.test(href)) socials.twitter = href;
    });
    if (Object.keys(socials).length) {
        out.socials = { ...(base.socials ?? {}), ...socials };
        if (socials.facebook) out.facebookUrl = socials.facebook;
        if (socials.instagram) out.instagramUrl = socials.instagram;
        if (socials.linkedin) out.linkedinUrl = socials.linkedin;
        if (socials.twitter) out.twitterUrl = socials.twitter;
    }

    const rev = parseReviews($, maxReviews);
    if (rev.reviews) out.reviews = rev.reviews;
    if (rev.rating) { out.rating = rev.rating; out.ratingScale = 5; }
    if (rev.reviewCount) out.reviewCount = rev.reviewCount;

    out.businessDetails = true;
    return out;
}

/** Merge detail fields over a base row (detail wins when present). */
export function mergeBusiness(base: BusinessRecord, detail: Partial<BusinessRecord>): BusinessRecord {
    return {
        ...base,
        ...Object.fromEntries(Object.entries(detail).filter(([, v]) => v !== undefined && v !== '')),
        type: 'business',
        platform: 'thomsonlocal',
        featureType: base.featureType,
        scrapedAt: new Date().toISOString(),
    };
}
