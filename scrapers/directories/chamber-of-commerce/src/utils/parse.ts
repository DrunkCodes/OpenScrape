/**
 * Page parsing for the directory.
 *
 * Category and city pages publish a structured catalog (cards with name,
 * category, address, phone, rating) plus a sub-category index; business pages
 * publish a full local-business profile. This module turns any of those pages
 * into plain records — it is the only site-specific mapping layer.
 */

import * as cheerio from 'cheerio';
import { normalizeUsPhoneValue } from './websiteContact.js';

const STAR_PX_PER_POINT = 16;

export interface TaxonomyLink {
    name: string;
    url: string;
    count: number | null;
}

export interface ParsedCard {
    listingId: string | null;
    name: string;
    profileUrl: string | null;
    category: string | null;
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    location: string | null;
    phone: string | null;
    rating: number | null;
    reviewCount: number | null;
    verified: boolean;
    imageUrl: string | null;
    priceRange: string | null;
}

export interface ParsedListingPage {
    cards: ParsedCard[];
    subCategories: TaxonomyLink[];
    pageNumbers: number[];
    hasNext: boolean;
}

export interface ParsedReview {
    rating: number | null;
    date: string | null;
    author: string | null;
    source: string | null;
    text: string;
}

export interface ParsedProfile {
    listingId: string | null;
    name: string;
    profileUrl: string;
    phone: string | null;
    phones: string[];
    website: string | null;
    email: string | null;
    emails: string[];
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    location: string | null;
    category: string | null;
    categories: string[];
    /** Catalog path segments of the category trail (slugs), e.g. ["contractors","plumbing-water"]. */
    categoryPath: string[];
    rating: number | null;
    reviewCount: number | null;
    employees: string | null;
    employeesMin: number | null;
    employeesMax: number | null;
    contactName: string | null;
    contactTitle: string | null;
    verified: boolean;
    hours: Array<{ days: string[]; opens: string | null; closes: string | null }>;
    services: string[];
    paymentMethods: string[];
    socials: Record<string, string>;
    geo: { lat: number; lng: number } | null;
    description: string | null;
    imageUrl: string | null;
    priceRange: string | null;
    reviews: ParsedReview[];
}

const DAY_MAP: Record<string, string> = {
    monday: 'Monday',
    tuesday: 'Tuesday',
    wednesday: 'Wednesday',
    thursday: 'Thursday',
    friday: 'Friday',
    saturday: 'Saturday',
    sunday: 'Sunday',
};

function decodeHtmlEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&#0?39;/g, "'")
        .replace(/&#x27;/gi, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/&#160;/g, ' ');
}

function clean(value: string | null | undefined): string | null {
    if (value == null) return null;
    const text = decodeHtmlEntities(String(value)).replace(/\s+/g, ' ').trim();
    return text || null;
}

/** Best-effort plain text from a fragment that may contain markup. */
function toPlainText(value: string | null | undefined): string | null {
    if (!value) return null;
    return clean(value.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' '));
}

/**
 * Escape raw control characters that sit inside JSON strings. Some pages
 * embed line breaks and tabs inside text values, which strict JSON rejects
 * even though every other part of the document is well-formed.
 */
function repairJsonControlChars(raw: string): string {
    let out = '';
    let inString = false;
    let escaped = false;
    for (const ch of raw) {
        if (inString) {
            if (escaped) {
                out += ch;
                escaped = false;
                continue;
            }
            if (ch === '\\') {
                out += ch;
                escaped = true;
                continue;
            }
            if (ch === '"') {
                out += ch;
                inString = false;
                continue;
            }
            if (ch === '\n') {
                out += '\\n';
                continue;
            }
            if (ch === '\r') {
                out += '\\r';
                continue;
            }
            if (ch === '\t') {
                out += '\\t';
                continue;
            }
            if (ch < ' ') {
                out += ' ';
                continue;
            }
            out += ch;
            continue;
        }
        if (ch === '"') inString = true;
        out += ch;
    }
    return out;
}

/** Pull all JSON-LD islands out of a page. */
export function parseJsonLd(html: string): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
        for (const candidate of [match[1], repairJsonControlChars(match[1])]) {
            try {
                const data = JSON.parse(candidate) as unknown;
                if (Array.isArray(data)) out.push(...(data as Record<string, unknown>[]));
                else if (data && typeof data === 'object') out.push(data as Record<string, unknown>);
                break;
            } catch {
                /* try the repaired form, then move on */
            }
        }
    }
    return out;
}

/** Every ItemList on the page, with its items. */
function itemLists(jsonLd: Record<string, unknown>[]): Array<{ name: string; items: Array<Record<string, unknown>> }> {
    const out: Array<{ name: string; items: Array<Record<string, unknown>> }> = [];
    for (const entry of jsonLd) {
        const entities = Array.isArray(entry.mainEntity)
            ? (entry.mainEntity as Record<string, unknown>[])
            : entry.mainEntity
              ? [entry.mainEntity as Record<string, unknown>]
              : [];
        for (const entity of entities) {
            if (entity['@type'] !== 'ItemList') continue;
            const elements = Array.isArray(entity.itemListElement) ? entity.itemListElement : [];
            const items = elements
                .map((el) => (el as { item?: Record<string, unknown> }).item)
                .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
            out.push({ name: typeof entity.name === 'string' ? entity.name : '', items });
        }
    }
    return out;
}

function findLocalBusiness(jsonLd: Record<string, unknown>[]): Record<string, unknown> | null {
    for (const entry of jsonLd) {
        const type = entry['@type'];
        const types = Array.isArray(type) ? type.map(String) : type ? [String(type)] : [];
        if (types.includes('LocalBusiness')) return entry;
    }
    return null;
}

function findFaq(jsonLd: Record<string, unknown>[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const entry of jsonLd) {
        if (entry['@type'] !== 'FAQPage') continue;
        const questions = Array.isArray(entry.mainEntity) ? entry.mainEntity : [];
        for (const question of questions as Record<string, unknown>[]) {
            const name = typeof question.name === 'string' ? question.name : '';
            const answer = (question.acceptedAnswer ?? {}) as Record<string, unknown>;
            const text = typeof answer.text === 'string' ? toPlainText(answer.text) : null;
            if (name && text) out.set(name.toLowerCase(), text);
        }
    }
    return out;
}

/** Decode the obfuscated mailbox form the directory uses on profile pages. */
export function decodeCfEmail(encoded: string | null | undefined): string | null {
    if (!encoded) return null;
    const hex = encoded.trim();
    if (hex.length < 4 || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) return null;
    const key = Number.parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hex.length; i += 2) {
        out += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16) ^ key);
    }
    const email = out.trim().toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) ? email : null;
}

/** The listing id inside any business profile path (`<id>-<slug>`). */
export function extractListingId(url: string | null | undefined): string | null {
    if (!url) return null;
    const match = url.match(/\/(\d{5,})-[a-z0-9-]+\/?$/i) ?? url.match(/\/place\/(\d{5,})/i);
    return match ? match[1] : null;
}

function splitAddress(raw: string | null): {
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
} {
    if (!raw) return { street: null, city: null, state: null, zipCode: null };
    const text = raw.replace(/\s+/g, ' ').trim();
    const match = text.match(/^(.*?)[,\s]+([A-Za-z .'-]+),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/);
    if (match) {
        return {
            street: clean(match[1]),
            city: clean(match[2]),
            state: match[3],
            zipCode: match[4],
        };
    }
    const zipOnly = text.match(/\b(\d{5}(?:-\d{4})?)\b/);
    return { street: clean(text), city: null, state: null, zipCode: zipOnly ? zipOnly[1] : null };
}

function ratingFromStarStyle(style: string | undefined, pxPerPoint = STAR_PX_PER_POINT): number | null {
    if (!style) return null;
    const match = style.match(/width:\s*([\d.]+)px/i);
    if (!match) return null;
    const rating = Number.parseFloat(match[1]) / pxPerPoint;
    if (!Number.isFinite(rating) || rating <= 0) return null;
    return Math.min(5, Math.round(rating * 10) / 10);
}

/**
 * Business cards on a catalog page. The page keeps one anchor per business
 * (a few layouts repeat it), so cards are keyed by listing id.
 */
export function parseCards(html: string): ParsedCard[] {
    const $ = cheerio.load(html);
    const byId = new Map<string, ParsedCard>();
    const ordered: ParsedCard[] = [];

    $('a[PlaceID]').each((_, element) => {
        const card = $(element);
        const profileUrl = clean(card.attr('href'));
        // The page marks each card with a PlaceID attribute; HTML parsing
        // lowercases attribute names, so both spellings are read.
        const listingId = clean(card.attr('placeid') ?? card.attr('PlaceID'));
        if (!profileUrl && !listingId) return;
        if (!profileUrl?.startsWith('/business-directory/')) return;

        const address = splitAddress(card.find('address').first().text());
        const rawAddress = clean(card.find('address').first().text());
        const reviewText = card.find('.coc-star-small').first().parent().text();
        const reviewMatch = reviewText.match(/\(\s*([\d,]+)\s+reviews?\s*\)/i);
        const classes = card.attr('class') ?? '';

        const candidate: ParsedCard = {
            listingId,
            name: clean(card.find('h3').first().text()) ?? 'Unknown',
            profileUrl,
            category: clean(card.find('h4').first().text()),
            street: address.street,
            city: address.city,
            state: address.state,
            zipCode: address.zipCode,
            location: rawAddress,
            phone: null,
            rating: ratingFromStarStyle(card.find('.coc-star-small').first().attr('style')),
            reviewCount: reviewMatch ? Number.parseInt(reviewMatch[1].replace(/,/g, ''), 10) : null,
            verified: /verified_member|owner[_-]verified/i.test(classes),
            imageUrl: clean(card.find('img').first().attr('src')),
            priceRange: null,
        };

        const key = listingId ?? rawAddress ?? candidate.name;
        if (byId.has(key)) {
            const existing = byId.get(key)!;
            // Keep the richest version of a repeated card.
            if (!existing.category && candidate.category) existing.category = candidate.category;
            if (existing.phone == null && candidate.phone) existing.phone = candidate.phone;
            if (existing.rating == null && candidate.rating) existing.rating = candidate.rating;
            if (existing.reviewCount == null && candidate.reviewCount) existing.reviewCount = candidate.reviewCount;
            return;
        }
        byId.set(key, candidate);
        ordered.push(candidate);
    });

    // Structured catalog block: phone numbers, exact addresses, images.
    const jsonLd = parseJsonLd(html);
    const structured = new Map<string, Record<string, unknown>>();
    for (const list of itemLists(jsonLd)) {
        for (const item of list.items) {
            const types = Array.isArray(item['@type']) ? item['@type'].map(String) : [String(item['@type'] ?? '')];
            if (!types.includes('LocalBusiness')) continue;
            const id = extractListingId(typeof item.sameAs === 'string' ? item.sameAs : null);
            if (id) structured.set(id, item);
        }
    }

    for (const card of ordered) {
        if (!card.listingId) continue;
        const item = structured.get(card.listingId);
        if (!item) continue;
        const address = (item.address ?? {}) as Record<string, unknown>;
        card.phone = normalizeUsPhoneValue(typeof item.telephone === 'string' ? item.telephone : null);
        card.street = clean(typeof address.streetAddress === 'string' ? address.streetAddress : card.street) ?? card.street;
        card.city = clean(typeof address.addressLocality === 'string' ? address.addressLocality : card.city) ?? card.city;
        card.state = (typeof address.addressRegion === 'string' ? address.addressRegion : card.state) ?? card.state;
        card.zipCode = (typeof address.postalCode === 'string' ? address.postalCode : card.zipCode) ?? card.zipCode;
        card.priceRange = clean(typeof item.priceRange === 'string' ? item.priceRange : null);
        const image = clean(typeof item.image === 'string' ? item.image : null);
        if (image) card.imageUrl = image;
        card.location =
            [card.street, [card.city, card.state].filter(Boolean).join(', '), card.zipCode]
                .filter(Boolean)
                .join(' ') || card.location;
    }

    return ordered;
}

/** Sub-category index published on a catalog page (name + full path). */
export function parseSubCategories(html: string): TaxonomyLink[] {
    const out = new Map<string, TaxonomyLink>();
    for (const list of itemLists(parseJsonLd(html))) {
        if (!/sub categor/i.test(list.name)) continue;
        for (const item of list.items) {
            const url = clean(typeof item.url === 'string' ? item.url : null);
            const name = clean(typeof item.name === 'string' ? item.name : null);
            if (url && name) out.set(url, { name, url, count: null });
        }
    }
    return [...out.values()];
}

/** Child categories one level below a catalog page, with their labels. */
export function parseChildCategories(html: string, pageUrl: string): TaxonomyLink[] {
    let basePath: string;
    try {
        basePath = new URL(pageUrl).pathname.replace(/\/+$/, '');
    } catch {
        return [];
    }
    const baseDepth = basePath.split('/').filter(Boolean).length;
    const $ = cheerio.load(html);
    const out = new Map<string, TaxonomyLink>();

    $('a[href]').each((_, element) => {
        const href = clean($(element).attr('href') ?? '') ?? '';
        if (!href.startsWith('/business-directory/')) return;
        const path = href.split('?')[0].replace(/\/+$/, '');
        if (!path.startsWith(`${basePath}/`)) return;
        const depth = path.split('/').filter(Boolean).length;
        if (depth !== baseDepth + 1) return;
        const label = clean($(element).text());
        const countMatch = label?.match(/\(([\d,]+)\)\s*$/);
        const name = label ? label.replace(/\s*-?\s*\([\d,]+\)\s*$/, '').trim() : null;
        out.set(path, {
            name: name || path.split('/').pop()!.replace(/-/g, ' '),
            url: path,
            count: countMatch ? Number.parseInt(countMatch[1].replace(/,/g, ''), 10) : null,
        });
    });

    return [...out.values()];
}

export interface ParsedListingPage extends ReturnType<typeof parseListingMeta> {
    cards: ParsedCard[];
    subCategories: TaxonomyLink[];
}

function parseListingMeta(html: string) {
    const pageNumbers = [...html.matchAll(/class="[^"]*page-link[^"]*"[^>]*>\s*(\d+)\s*</g)].map((m) =>
        Number.parseInt(m[1], 10),
    );
    const hasNext = /<a[^>]+class="[^"]*next page-link[^"]*"/i.test(html) || /href="[^"]*\?page=\d+"/i.test(html);
    return { pageNumbers, hasNext };
}

/** Everything a catalog page carries. */
export function parseListingPage(html: string, pageUrl: string): ParsedListingPage {
    return {
        cards: parseCards(html),
        subCategories: [...parseSubCategories(html), ...parseChildCategories(html, pageUrl)],
        ...parseListingMeta(html),
    };
}

export interface CitySuggestion {
    id: string;
    slug: string;
    name: string;
}

/** Location suggestions for a typed place. */
export function parseCitySuggestions(body: string): CitySuggestion[] {
    try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        const list = Array.isArray(parsed.result)
            ? (parsed.result as unknown[])
            : ((parsed.result as { result?: unknown[] })?.result ?? []);
        const out: CitySuggestion[] = [];
        for (const entry of list) {
            const item = entry as Record<string, unknown>;
            const slug = clean(typeof item.slug === 'string' ? item.slug : null);
            const name = clean(typeof item.name === 'string' ? item.name : null);
            if (!slug || !name) continue;
            out.push({ id: String(item.id ?? ''), slug: slug.replace(/^\/+/, ''), name });
        }
        return out;
    } catch {
        return [];
    }
}

export interface CategorySuggestion {
    id: string;
    slug: string;
    name: string;
}

export interface PlaceSuggestion {
    name: string;
    /** Catalog path of the business page, e.g. "business-directory/texas/austin/plumber/123-name". */
    slug: string;
}

/** Business suggestions for a typed keyword — each one is a real catalog page. */
export function parsePlaceSuggestions(body: string): PlaceSuggestion[] {
    try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        const out: PlaceSuggestion[] = [];
        for (const value of Object.values(parsed)) {
            const item = value as Record<string, unknown>;
            if (!item || typeof item !== 'object' || item.type !== 'place') continue;
            const slug = clean(typeof item.slug === 'string' ? item.slug : null);
            const name = clean(typeof item.name === 'string' ? item.name : null);
            if (!slug || !name) continue;
            out.push({ name, slug: slug.replace(/^\/+|\/+$/g, '') });
        }
        return out;
    } catch {
        return [];
    }
}

/** Category suggestions for a typed keyword. */
export function parseCategorySuggestions(body: string): CategorySuggestion[] {
    try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        const out: CategorySuggestion[] = [];
        for (const value of Object.values(parsed)) {
            const item = value as Record<string, unknown>;
            if (!item || typeof item !== 'object') continue;
            if (item.type !== 'category') continue;
            const slug = clean(typeof item.slug === 'string' ? item.slug : null);
            const name = clean(typeof item.name === 'string' ? item.name : null);
            if (!slug || !name) continue;
            out.push({ id: String(item.id ?? ''), slug, name });
        }
        return out;
    } catch {
        return [];
    }
}

/** Employee-size wording, e.g. "2-5", "20+", "50-100". */
function parseEmployees(text: string | null): { range: string | null; min: number | null; max: number | null } {
    if (!text) return { range: null, min: null, max: null };
    const match = text.match(/([\d,]+\s*(?:\+|-|–|to)\s*[\d,]*|\d+)/);
    if (!match) return { range: null, min: null, max: null };
    const range = clean(match[1]);
    const numbers = (range ?? '').match(/\d+/g)?.map((n) => Number.parseInt(n, 10)) ?? [];
    return {
        range,
        min: numbers.length ? numbers[0] : null,
        max: numbers.length > 1 ? numbers[numbers.length - 1] : null,
    };
}

/** Public reviews rendered on the business page. */
function parseReviews(html: string, jsonLd: Record<string, unknown>[]): ParsedReview[] {
    const $ = cheerio.load(html);
    const out: ParsedReview[] = [];
    const seen = new Set<string>();

    // Rendered cards first: they carry author, date, and the source label.
    $('div.review').each((_, element) => {
        if (out.length >= 50) return;
        const block = $(element);
        const time = clean(block.find('time').first().text());
        const quote = clean(block.find('.coc-quote').first().text());
        const author = clean(block.find('h4').first().text())?.replace(/\s*on\s+Google\s*$/i, '').trim() ?? null;
        if (!quote && !author) return;
        const source = clean(block.find('sub.ReviewSubtext').first().text())?.replace(/^on\s+/i, '') ?? null;
        const key = `${author}|${time}|${quote}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push({
            rating: ratingFromStarStyle(block.find('.coc-star').first().attr('style'), 24),
            date: time,
            author,
            source,
            text: quote ?? '',
        });
    });

    // Structured block is the fallback when the page renders no review cards.
    if (!out.length) {
        const business = findLocalBusiness(jsonLd);
        const reviews = Array.isArray(business?.review) ? (business?.review as Record<string, unknown>[]) : [];
        for (const review of reviews) {
            if (out.length >= 50) break;
            const rating = (review.reviewRating ?? {}) as Record<string, unknown>;
            const author = (review.author ?? {}) as Record<string, unknown>;
            const text = clean(typeof review.reviewBody === 'string' ? review.reviewBody : null) ?? '';
            const authorName = clean(typeof author.name === 'string' ? author.name : null);
            const key = `${authorName}|${text}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({
                rating: Number.parseFloat(String(rating.ratingValue ?? '')) || null,
                date: null,
                author: authorName,
                source: clean(typeof review.publisher === 'string' ? review.publisher : null),
                text,
            });
        }
    }

    return out;
}

/** Full business page → structured record. */
export function parseProfilePage(html: string, profileUrl: string): ParsedProfile {
    const jsonLd = parseJsonLd(html);
    const business = findLocalBusiness(jsonLd);
    const faq = findFaq(jsonLd);
    const $ = cheerio.load(html);

    const address = (business?.address ?? {}) as Record<string, unknown>;
    const aggregate = (business?.aggregateRating ?? {}) as Record<string, unknown>;
    const geoRaw = (business?.geo ?? {}) as Record<string, unknown>;
    const lat = Number.parseFloat(String(geoRaw.latitude ?? ''));
    const lng = Number.parseFloat(String(geoRaw.longitude ?? ''));
    const geo = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

    const listingId = extractListingId(profileUrl) ?? extractListingId(typeof business?.sameAs === 'string' ? business.sameAs : null);

    const name =
        clean(typeof business?.name === 'string' ? business.name : null) ??
        clean($('h1').first().text()) ??
        'Unknown';

    // Category trail comes from the breadcrumb block: state, city, then the
    // category path, then the business itself.
    const categories: string[] = [];
    const categoryPath: string[] = [];
    for (const entry of jsonLd) {
        if (entry['@type'] !== 'BreadcrumbList') continue;
        const items = Array.isArray(entry.itemListElement) ? (entry.itemListElement as Record<string, unknown>[]) : [];
        const crumbs = items.map((item) => (item.item ?? {}) as Record<string, unknown>);
        // Home, Business Directory, State, City, ...category path..., business.
        const inner = crumbs.slice(4, Math.max(4, crumbs.length - 1));
        for (const crumb of inner) {
            const label = clean(typeof crumb.name === 'string' ? crumb.name : null);
            if (label && label.toLowerCase() !== name.toLowerCase()) categories.push(label);
            const id = typeof crumb['@id'] === 'string' ? crumb['@id'] : null;
            if (!id) continue;
            const segments = id.split('/business-directory/')[1]?.split('/').filter(Boolean) ?? [];
            // Drop the leading state + city segments.
            categoryPath.push(...segments.slice(2));
        }
    }

    const hours: ParsedProfile['hours'] = [];
    const specs = Array.isArray(business?.openingHoursSpecification) ? business?.openingHoursSpecification : [];
    for (const spec of specs as Record<string, unknown>[]) {
        const daysRaw = Array.isArray(spec.dayOfWeek) ? spec.dayOfWeek : [spec.dayOfWeek];
        const days = daysRaw
            .map((day) => DAY_MAP[String(day).replace('https://schema.org/', '').toLowerCase()] ?? null)
            .filter((day): day is string => Boolean(day));
        if (!days.length) continue;
        hours.push({
            days,
            opens: clean(typeof spec.opens === 'string' ? spec.opens : null),
            closes: clean(typeof spec.closes === 'string' ? spec.closes : null),
        });
    }

    // Contact surface: published phone links, mailboxes, social profiles.
    const phones = new Set<string>();
    $('[selector-type="Phone"], a[href^="tel:"]').each((_, element) => {
        const el = $(element);
        const raw = el.attr('href')?.startsWith('tel:') ? el.attr('href')!.slice(4) : el.text();
        const phone = normalizeUsPhoneValue(raw);
        if (phone) phones.add(phone);
    });
    const structuredPhone = normalizeUsPhoneValue(typeof business?.telephone === 'string' ? business.telephone : null);
    if (structuredPhone) phones.add(structuredPhone);

    const emails = new Set<string>();
    const structuredEmail = clean(typeof business?.email === 'string' ? business.email : null)?.toLowerCase();
    if (structuredEmail && structuredEmail.includes('@')) emails.add(structuredEmail);
    $('a[href*="email-protection"]').each((_, element) => {
        const decoded = decodeCfEmail($(element).attr('data-cfemail'));
        if (decoded) emails.add(decoded);
    });
    for (const match of html.matchAll(/data-cfemail="([0-9a-f]{20,})"/gi)) {
        const decoded = decodeCfEmail(match[1]);
        if (decoded) emails.add(decoded);
    }
    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const decoded = decodeURIComponent(match[1]).trim().toLowerCase();
        if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(decoded)) emails.add(decoded);
    }

    const socials: Record<string, string> = {};
    $('[selector-type]').each((_, element) => {
        const el = $(element);
        const kind = (el.attr('selector-type') ?? '').toLowerCase();
        if (!['facebook', 'linkedin', 'twitter', 'instagram', 'youtube', 'tiktok', 'pinterest'].includes(kind)) return;
        const href = clean(el.find('a').attr('href') ?? el.attr('href'));
        if (href && /^https?:/i.test(href)) socials[kind === 'twitter' ? 'twitter' : kind] = href;
    });

    // Services and payment methods are simple labelled lists.
    const listAfter = (label: RegExp): string[] => {
        const items: string[] = [];
        $('h3').each((_, element) => {
            const heading = $(element).text().replace(/\s+/g, ' ').trim();
            if (!label.test(heading)) return;
            $(element)
                .nextAll('ul')
                .first()
                .find('li')
                .each((__, li) => {
                    const value = clean($(li).text());
                    if (value && value.length < 60) items.push(value);
                });
        });
        return [...new Set(items)].slice(0, 25);
    };

    const services = listAfter(/^Services$/i);
    const paymentMethods = listAfter(/payment methods/i);

    // Key contact card: name plus role, when the listing publishes one.
    let contactName: string | null = null;
    let contactTitle: string | null = null;
    $('h3').each((_, element) => {
        const heading = $(element).text().replace(/\s+/g, ' ').trim();
        if (!/key contacts/i.test(heading)) return;
        const card = $(element).closest('.card');
        const name = clean(card.find('h5').first().text());
        const title = clean(card.find('h6').first().text());
        if (name) contactName = name;
        if (title) contactTitle = title;
    });

    const faqText = (needle: RegExp): string | null => {
        for (const [question, answer] of faq) {
            if (needle.test(question)) return answer;
        }
        return null;
    };
    const sizeText = faqText(/how big/i);
    const employees = parseEmployees(sizeText);

    let faqContact: string | null = null;
    const contactAnswer = faqText(/key contact/i);
    if (!contactName && contactAnswer) {
        faqContact = contactAnswer.match(/contact\s+([A-Z][^,.]+?)\s+at\b/)?.[1]?.trim() ?? null;
    }

    const businessType = clean(typeof business?.additionalType === 'string' ? business.additionalType : null);
    const website = clean(typeof business?.url === 'string' ? business.url : null);

    return {
        listingId,
        name,
        profileUrl,
        phone: [...phones][0] ?? null,
        phones: [...phones].slice(0, 5),
        website,
        email: [...emails][0] ?? null,
        emails: [...emails].slice(0, 5),
        street: clean(typeof address.streetAddress === 'string' ? address.streetAddress : null),
        city: clean(typeof address.addressLocality === 'string' ? address.addressLocality : null),
        state: clean(typeof address.addressRegion === 'string' ? address.addressRegion : null),
        zipCode: clean(typeof address.postalCode === 'string' ? String(address.postalCode) : null),
        location:
            [
                clean(typeof address.streetAddress === 'string' ? address.streetAddress : null),
                [clean(typeof address.addressLocality === 'string' ? address.addressLocality : null), clean(typeof address.addressRegion === 'string' ? address.addressRegion : null)]
                    .filter(Boolean)
                    .join(', '),
                clean(typeof address.postalCode === 'string' ? String(address.postalCode) : null),
            ]
                .filter(Boolean)
                .join(' ') || null,
        category: categories.length ? categories[categories.length - 1] : businessType,
        categories: categories.length ? categories : businessType ? [businessType] : [],
        categoryPath: [...new Set(categoryPath)],
        rating: Number.parseFloat(String(aggregate.ratingValue ?? '')) || null,
        reviewCount: Number.parseInt(String(aggregate.reviewCount ?? aggregate.ratingCount ?? ''), 10) || null,
        employees: employees.range,
        employeesMin: employees.min,
        employeesMax: employees.max,
        contactName: contactName ?? faqContact,
        contactTitle,
        verified: /owner verified/i.test(html),
        hours,
        services,
        paymentMethods,
        socials,
        geo,
        description: toPlainText(typeof business?.description === 'string' ? business.description : null)?.slice(0, 1200) ?? null,
        imageUrl: clean(typeof business?.image === 'string' ? business.image : null),
        priceRange: clean(typeof business?.priceRange === 'string' ? business.priceRange : null),
        reviews: parseReviews(html, jsonLd),
    };
}
