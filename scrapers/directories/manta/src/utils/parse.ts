/**
 * Manta parsers: results cards and company pages.
 *
 * Everything is add-only — a field that cannot be found is simply left out of
 * the patch, and the caller merges it onto the row it already has.
 */

import * as cheerio from 'cheerio';
import type { BusinessRecord, ReviewItem } from '../types.js';
import { absoluteUrl, cleanProfileUrl, decodeWebsiteLink, extractCompanyId } from './urls.js';

function clean(s: string): string {
    return String(s || '').replace(/\s+/g, ' ').trim();
}

function decodeEntities(s: string): string {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&apos;/g, "'")
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
}

function formatPhone(raw?: string): string | undefined {
    const value = clean(raw || '');
    if (!value) return undefined;
    const digits = value.replace(/\D/g, '');
    const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (ten.length === 10) return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
    return value;
}

export interface ListingMeta {
    keyword?: string;
    location?: string;
    taskIndex?: number;
    taskLabel?: string;
}

function isUsable(value: string | undefined): value is string {
    if (!value) return false;
    const v = value.trim().toLowerCase();
    return Boolean(v) && v !== 'undefined' && v !== 'null' && v !== 'n/a' && v !== '-';
}

/**
 * Coordinates + ratings travel with the results page as map pin data. Pairing
 * them to rows gives map-ready fast cards without an extra lookup.
 */
export function parseMarkerData(html: string): Map<string, { lat: number; lng: number; rating?: number }> {
    const out = new Map<string, { lat: number; lng: number; rating?: number }>();
    const re = /var coordinates = '(-?[\d.]+),(-?[\d.]+)'[\s\S]{0,400}?url: "(\/c\/[^"]+)"/g;
    for (const m of html.matchAll(re)) {
        const lat = Number(m[1]);
        const lng = Number(m[2]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        if (lat === 0 && lng === 0) continue;
        out.set(extractCompanyId(m[3]!) || m[3]!, { lat, lng });
    }
    // A second pass picks up the rating that sits next to the same pin.
    const ratingRe = /url: "(\/c\/[^"]+)"[\s\S]{0,200}?rating: "([\d.]+)"/g;
    for (const m of html.matchAll(ratingRe)) {
        const key = extractCompanyId(m[1]!);
        if (!key) continue;
        const rating = Number(m[2]);
        const entry = out.get(key);
        if (entry && Number.isFinite(rating) && rating > 0) entry.rating = rating;
    }
    return out;
}

/** The card wrapper for a results anchor: the largest ancestor holding one title link. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCheerio = cheerio.Cheerio<any>;

function findCard(anchor: AnyCheerio): AnyCheerio {
    let el = anchor.parent();
    let best = el;
    for (let i = 0; i < 9 && el.length; i += 1) {
        if (el.find('a[href^="/c/"]').length > 1) break;
        best = el;
        el = el.parent();
    }
    return best;
}

/** Read the street / "City, ST" pair from a card's location block. */
function readLocationBlock($: cheerio.CheerioAPI, card: AnyCheerio): { street?: string; city?: string; state?: string } {
    const icon = card.find('i.fa-map-marker-alt').first();
    const wrap = icon.parent();
    let lines = wrap
        .find('div.ml-2')
        .children('div')
        .map((_, el) => clean($(el).text()))
        .get()
        .filter(Boolean);
    if (!lines.length) {
        lines = clean(wrap.text())
            .split(/\s{2,}|\n/)
            .map(clean)
            .filter(Boolean);
    }
    if (!lines.length) return {};

    const last = lines[lines.length - 1]!;
    const cityState = last.match(/^(.+?),\s*([A-Za-z]{2})$/);
    const out: { street?: string; city?: string; state?: string } = {};
    if (cityState) {
        out.city = cityState[1]!.trim();
        out.state = cityState[2]!.toUpperCase();
        if (lines.length > 1) out.street = lines[0];
    } else if (lines.length > 1) {
        out.street = lines.slice(0, -1).join(', ');
        out.city = last;
    } else {
        out.city = last;
    }
    return out;
}

/**
 * Read the industry line from a result card.
 * The source frequently renders it as the literal string "undefined" — that is
 * dropped rather than exported as a category.
 */
function readCardCategory($: cheerio.CheerioAPI, card: AnyCheerio, cardText: string): string | undefined {
    let candidate = '';
    card.find('span, div').each((_, el) => {
        const text = clean($(el).text());
        if (!/^Categorized under\b/i.test(text)) return;
        candidate = text.replace(/^Categorized under\s*/i, '');
        return false;
    });
    if (!candidate) {
        candidate = cardText.match(/Categorized under\s+([^|]{2,80})/i)?.[1] || '';
    }
    candidate = clean(candidate);
    if (!isUsable(candidate)) return undefined;
    if (/undefined/i.test(candidate)) return undefined;
    // Guard against a runaway capture bleeding into the description.
    if (candidate.length > 80) return undefined;
    return candidate;
}

/** Parse a results page into one row per business. */
export function parseSearchResults(html: string, meta: ListingMeta): BusinessRecord[] {
    const $ = cheerio.load(html);
    const markers = parseMarkerData(html);
    const byUrl = new Map<string, BusinessRecord>();
    const scrapedAt = new Date().toISOString();

    $('a[href^="/c/"]').each((_, el) => {
        const anchor = $(el) as unknown as AnyCheerio;
        const href = $(el).attr('href') || '';
        const profileId = extractCompanyId(href);
        if (!profileId) return;
        const profileUrl = cleanProfileUrl(absoluteUrl(href));
        const name = decodeEntities(clean($(el).text()));
        if (!name || name.length < 2) return;
        if (byUrl.has(profileUrl)) return;

        const card = findCard(anchor);
        const loc = readLocationBlock($, card);

        const phoneIcon = card.find('i.fa-phone').first();
        const phone = phoneIcon.length
            ? formatPhone(phoneIcon.parent().find('div').first().text())
            : undefined;

        const websiteHref = card.find('a[href*="/urlverify"], a[href*="redirect="]').first().attr('href');
        const website = decodeWebsiteLink(websiteHref);

        const cardText = clean(card.text());
        // The badge only renders when the listing is claimed.
        const claimed = /\bCLAIMED\b/.test(cardText);
        const category = readCardCategory($, card, cardText);

        const description = clean(card.find('div.clamp').first().text()) || undefined;
        const marker = markers.get(profileId);

        const record: BusinessRecord = {
            type: 'business',
            platform: 'manta',
            featureType: 'search',
            name,
            profileUrl,
            profileId,
            category,
            description: isUsable(description) ? description : undefined,
            phone,
            website,
            street: isUsable(loc.street) ? loc.street : undefined,
            city: isUsable(loc.city) ? loc.city : undefined,
            state: isUsable(loc.state) ? loc.state : undefined,
            lat: marker?.lat,
            lng: marker?.lng,
            rating: marker?.rating,
            claimed: claimed || undefined,
            source: 'directory',
            detailsFetched: false,
            leadDetails: false,
            searchKeyword: meta.keyword,
            searchLocation: meta.location,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: meta.taskLabel,
            scrapedAt,
        };
        const parts = [record.street, record.city, record.state].filter(Boolean);
        if (parts.length) record.location = parts.join(', ');
        byUrl.set(profileUrl, record);
    });

    return [...byUrl.values()];
}

/** Industry path from the page's breadcrumb data, top level → most specific. */
function readBreadcrumbs($: cheerio.CheerioAPI): string[] {
    for (const el of $('script[type="application/ld+json"]').toArray()) {
        try {
            const json = JSON.parse($(el).html() || '{}');
            const nodes = Array.isArray(json) ? json : [json];
            for (const node of nodes) {
                if (!node || node['@type'] !== 'BreadcrumbList') continue;
                const items = Array.isArray(node.itemListElement) ? node.itemListElement : [];
                const names = items
                    .map((item: { item?: { name?: string }; name?: string }) => clean(item?.item?.name || item?.name || ''))
                    .filter(Boolean);
                if (names.length) return names;
            }
        } catch {
            /* ignore malformed data */
        }
    }
    return [];
}

/** Public reviews carried on the page in structured form. */
function readStructuredReviews($: cheerio.CheerioAPI): ReviewItem[] {
    const out: ReviewItem[] = [];
    for (const el of $('script[type="application/ld+json"]').toArray()) {
        try {
            const json = JSON.parse($(el).html() || '{}');
            const nodes = Array.isArray(json) ? json : [json];
            for (const node of nodes) {
                const reviews = Array.isArray(node?.review) ? node.review : [];
                for (const r of reviews) {
                    out.push({
                        author: clean(r?.author?.name || r?.author || '') || undefined,
                        date: clean(r?.datePublished || '') || undefined,
                        rating: Number(r?.reviewRating?.ratingValue) || undefined,
                        text: clean(r?.reviewBody || r?.description || '') || undefined,
                    });
                }
            }
        } catch {
            /* ignore */
        }
    }
    return out;
}

/** Parse a company page into a partial row. */
export function parseCompanyPage(html: string, base: BusinessRecord): Partial<BusinessRecord> {
    const $ = cheerio.load(html);
    const out: Partial<BusinessRecord> = {};

    // ── Structured business data on the page ──
    for (const el of $('script[type="application/ld+json"]').toArray()) {
        try {
            const json = JSON.parse($(el).html() || '{}');
            const nodes = Array.isArray(json) ? json : [json];
            for (const node of nodes) {
                if (!node || typeof node !== 'object') continue;
                if (typeof node['@type'] !== 'string' || !/Business|Organization/i.test(node['@type'])) continue;
                if (node.name) out.name = decodeEntities(clean(String(node.name)));
                if (node.description) out.description = decodeEntities(clean(String(node.description)));
                if (node.telephone) out.phone = formatPhone(String(node.telephone));
                const addr = node.address || {};
                if (addr.streetAddress) out.street = decodeEntities(clean(String(addr.streetAddress)));
                if (addr.addressLocality) out.city = decodeEntities(clean(String(addr.addressLocality)));
                if (addr.addressRegion) out.state = clean(String(addr.addressRegion));
                if (addr.postalCode) out.zipCode = clean(String(addr.postalCode));
                if (addr.addressCountry) out.country = clean(String(addr.addressCountry));
                const geo = node.geo || {};
                const lat = Number(geo.latitude);
                const lng = Number(geo.longitude);
                if (Number.isFinite(lat) && lat !== 0) out.lat = lat;
                if (Number.isFinite(lng) && lng !== 0) out.lng = lng;
                const sameAs = Array.isArray(node.sameAs) ? node.sameAs : node.sameAs ? [node.sameAs] : [];
                const site = sameAs.find((u: unknown) => typeof u === 'string' && /^https?:/i.test(u));
                if (site && !/manta\.com/i.test(String(site))) out.website = clean(String(site));
                if (node.logo && typeof node.logo === 'string') out.logoUrl = clean(node.logo);
                const ratingValue = Number(node.aggregateRating?.ratingValue);
                const reviewCount = Number(node.aggregateRating?.reviewCount ?? node.aggregateRating?.ratingCount);
                if (Number.isFinite(ratingValue) && ratingValue > 0) out.rating = ratingValue;
                if (Number.isFinite(reviewCount) && reviewCount > 0) out.reviewCount = reviewCount;
            }
        } catch {
            /* ignore malformed data */
        }
    }

    // ── On-page fallbacks ──
    const tel = $('a[href^="tel:"]').first().attr('href');
    if (!out.phone && tel) out.phone = formatPhone(tel.replace(/^tel:/i, ''));

    const websiteHref = $('a[href*="/urlverify"], a[href*="redirect="]').first().attr('href');
    if (!out.website && websiteHref) {
        const decoded = decodeWebsiteLink(websiteHref);
        if (decoded) out.website = decoded;
    }

    const categories = readBreadcrumbs($);
    if (categories.length) {
        // Drop the leading geography crumbs; keep the industry path.
        const industry = categories.filter((c) => !/^U\.S\.?$/i.test(c)).slice(1);
        out.categories = industry.length ? industry : categories;
    }

    const bodyText = clean($('body').text());
    if (!out.category) {
        const type = bodyText.match(/Type\s+(.{2,80}?)\s+(?:Location|Phone|Listing status)\b/i)?.[1];
        const heading = $('h1').first().text();
        const industry = $('[data-test="company-industry"], .company-industry').first().text();
        const candidate =
            clean(industry) || clean(type || '') || (out.categories?.length ? out.categories[out.categories.length - 1]! : '');
        if (isUsable(candidate) && candidate !== clean(heading)) out.category = candidate;
    }

    if (out.claimed === undefined) {
        if (/Listing status\s+CLAIMED/i.test(bodyText) || /(^|\s)CLAIMED(\s|$)/.test(bodyText)) out.claimed = true;
    }
    if (out.ownerVerified === undefined && /Owner Verified/i.test(bodyText)) out.ownerVerified = true;

    if (!out.rating) {
        const rating = bodyText.match(/([\d.]+)\s*\/\s*5\.0\s*Average Rating/i)?.[1];
        const parsed = Number(rating);
        if (Number.isFinite(parsed) && parsed > 0) out.rating = parsed;
    }

    if (!out.zipCode) {
        const zip = bodyText.match(/,\s*[A-Z]{2}\s*[·•]\s*(\d{5})(?:-\d{4})?/)?.[1];
        if (zip) out.zipCode = zip;
    }

    const description =
        out.description ||
        clean($('div.clamp').first().text()) ||
        decodeEntities(clean($('meta[name="description"]').attr('content') || ''));
    if (isUsable(description)) {
        // The page's own blurb is often prefixed with the company name.
        const name = out.name || base.name;
        let text = description;
        if (name && text.toLowerCase().startsWith(name.toLowerCase())) {
            text = text.slice(name.length).replace(/^[\s.,:–-]+/, '').trim();
        }
        out.description = isUsable(text) ? text : description;
    }

    const reviews = readStructuredReviews($);
    if (reviews.length) {
        out.reviews = reviews.slice(0, 20);
        if (!out.reviewCount) out.reviewCount = reviews.length;
    }

    const parts = [out.street ?? base.street, out.city ?? base.city, out.state ?? base.state, out.zipCode ?? base.zipCode].filter(Boolean);
    if (parts.length) out.location = parts.join(', ');

    return out;
}

/** Merge a patch onto a row — only non-empty values overwrite, nothing is removed. */
export function mergeRecord(base: BusinessRecord, extra: Partial<BusinessRecord>): BusinessRecord {
    const out = { ...base } as BusinessRecord & Record<string, unknown>;
    for (const [key, value] of Object.entries(extra)) {
        if (value == null || value === '') continue;
        if (Array.isArray(value) && !value.length) continue;
        out[key] = value;
    }
    out.scrapedAt = new Date().toISOString();
    return out as BusinessRecord;
}
