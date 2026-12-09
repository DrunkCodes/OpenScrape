/**
 * Parsing + record mapping for Superpages business data.
 * Pure functions — the network layer lives in superpagesClient.ts.
 */
import * as cheerio from 'cheerio';
import type { FeatureType, BusinessRecord, BusinessReviewRecord } from '../types.js';

export const SUPERPAGES_BASE = 'https://www.superpages.com';

export function nowIso(): string { return new Date().toISOString(); }

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

function cleanText(v: string | undefined | null): string | null {
    const trimmed = (v ?? '').replace(/\s+/g, ' ').trim();
    return trimmed || null;
}

function uniqueList(values: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of values) {
        const value = cleanText(raw);
        if (!value) continue;
        const key = value.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(value);
    }
    return out;
}

/**
 * Superpages expresses star ratings as words on the star element:
 * "five", "four half" (4.5), "three", "zero" …
 */
export function ratingFromClassWords(className: string | undefined | null): number | null {
    if (!className) return null;
    const tokens = className.toLowerCase().split(/\s+/).filter(Boolean);
    const WORDS: Record<string, number> = {
        zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
    };
    let base: number | null = null;
    let half = false;
    for (const token of tokens) {
        if (token in WORDS) base = WORDS[token];
        else if (token === 'half') half = true;
    }
    if (base === null) return null;
    return half ? base + 0.5 : base;
}

/** "New York, NY 10001" → city / state / postal code. */
export function splitLocality(locality: string | null): { city: string | null; state: string | null; postalCode: string | null } {
    const text = cleanText(locality);
    if (!text) return { city: null, state: null, postalCode: null };
    const match = text.match(/^(.*?),\s*([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/);
    if (match) {
        return { city: cleanText(match[1]), state: match[2].toUpperCase(), postalCode: match[3] ?? null };
    }
    return { city: text, state: null, postalCode: null };
}

/** Canonical display form for US phone numbers; other formats pass through. */
export function canonicalPhone(raw: string | null | undefined): string | null {
    const value = cleanText(raw);
    if (!value) return null;
    const digits = value.replace(/\D/g, '');
    if (digits.length === 10) {
        return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    if (digits.length === 11 && digits.startsWith('1')) {
        return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
    }
    return value;
}

/** Digits-only identity so the same number in two formats is one phone. */
export function phoneKey(raw: string | null | undefined): string {
    const digits = (raw ?? '').replace(/\D/g, '');
    return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
}

/** Canonical phones, de-duplicated by number, with `exclude` removed. */
export function normalizePhoneList(values: string[], exclude?: string | null): string[] {
    const excludeKey = phoneKey(exclude);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of values) {
        const canonical = canonicalPhone(value);
        if (!canonical) continue;
        const key = phoneKey(canonical);
        if (!key || key === excludeKey || seen.has(key)) continue;
        seen.add(key);
        out.push(canonical);
    }
    return out;
}

export function domainFromUrl(url: string | null): string | null {
    if (!url) return null;
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host.replace(/^www\./, '') || null;
    } catch {
        return null;
    }
}

export function absoluteUrl(href: string | null | undefined): string | null {
    const value = cleanText(href);
    if (!value) return null;
    try {
        return new URL(value, SUPERPAGES_BASE).toString();
    } catch {
        return null;
    }
}

/**
 * Business ID: the card's data attribute when available, else the `lid`
 * query value, else the numeric suffix of the profile path slug.
 */
export function businessIdFromUrl(url: string): string | null {
    try {
        const parsed = new URL(url, SUPERPAGES_BASE);
        const lid = parsed.searchParams.get('lid');
        if (lid && /^\d{6,}$/.test(lid)) return lid;
    } catch {
        /* relative or malformed — fall through to the slug */
    }
    const match = url.match(/-(\d{6,})(?:[/?#]|$)/);
    return match ? match[1] : null;
}

export function isSuperpagesUrl(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'superpages.com' || host.endsWith('.superpages.com');
    } catch {
        return false;
    }
}

/* ── Parsed shapes (pre-record) ─────────────────────────────── */

export interface ParsedBusiness {
    businessId: string | null;
    businessName: string | null;
    url: string;
    categories: string[];
    phone: string | null;
    extraPhones: string[];
    website: string | null;
    emails: string[];
    socialLinks: Record<string, string>;
    socialUrls: string[];
    streetAddress: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    latitude: number | null;
    longitude: number | null;
    rating: number | null;
    reviewCount: number | null;
    yearsInBusiness: number | null;
    claimed: boolean | null;
    openStatus: string | null;
    hours: Record<string, string> | null;
    payments: string[];
    description: string | null;
    sponsored: boolean;
}

function emptyParsed(url: string): ParsedBusiness {
    return {
        businessId: businessIdFromUrl(url),
        businessName: null,
        url,
        categories: [],
        phone: null,
        extraPhones: [],
        website: null,
        emails: [],
        socialLinks: {},
        socialUrls: [],
        streetAddress: null,
        city: null,
        state: null,
        postalCode: null,
        country: null,
        latitude: null,
        longitude: null,
        rating: null,
        reviewCount: null,
        yearsInBusiness: null,
        claimed: null,
        openStatus: null,
        hours: null,
        payments: [],
        description: null,
        sponsored: false,
    };
}

export interface ParsedSearchResult {
    businesses: ParsedBusiness[];
    totalCount: number | null;
    hasMore: boolean;
}

/* ── Search results ─────────────────────────────────────────── */

/** Strip the call-to-action suffix the directory appends to card phone numbers. */
function cleanCardPhone(raw: string | null): string | null {
    const text = cleanText(raw);
    if (!text) return null;
    return cleanText(text.replace(/\s*Call Now\s*$/i, ''));
}

/**
 * Split a full-line address ("1674 1st Ave, New York, NY 10128") into a
 * street part and a locality part ("New York, NY 10128").
 */
function splitFullAddressLine(line: string | null): { street: string | null; locality: string | null } {
    const text = cleanText(line);
    if (!text) return { street: null, locality: null };
    const match = text.match(/^(.*?),\s*([A-Za-z][\w .'-]*,\s*[A-Za-z]{2}\s+\d{5}(?:-\d{4})?)\s*$/);
    if (match) return { street: cleanText(match[1]), locality: cleanText(match[2]) };
    return { street: text, locality: null };
}

export function parseSearchResults(html: string, options: { includeSponsored?: boolean } = {}): ParsedSearchResult {
    const $ = cheerio.load(html);
    const businesses: ParsedBusiness[] = [];

    $('.search-results .result').each((_, el) => {
        const card = $(el);
        const sponsored = card.closest('.center-afs, .center-ads, .search-results.ads').length > 0;
        if (sponsored && !options.includeSponsored) return;

        const anchor = card.find('a.business-name').first();
        const url = absoluteUrl(anchor.attr('href'));
        if (!url) return;

        const parsed = emptyParsed(url);
        parsed.sponsored = sponsored;
        parsed.businessName = cleanText(card.find('a.business-name span').first().text())
            ?? cleanText(anchor.text())
            ?? cleanText(card.find('.business-name').first().text());
        const rawId = cleanText(card.attr('data-ypid')) ?? cleanText((card.attr('id') ?? '').replace(/^lid-/, ''));
        parsed.businessId = /^\d+$/.test(rawId ?? '') ? rawId : businessIdFromUrl(url);

        parsed.categories = uniqueList(
            card.find('.categories a').map((_i, c) => $(c).text()).get(),
        );
        parsed.phone = cleanCardPhone(card.find('.call-number').first().text())
            ?? cleanCardPhone(card.find('.phones.phone.primary').first().text())
            ?? cleanCardPhone(card.find('.phone').first().text());
        const localityText = cleanText(card.find('.locality').first().text());
        if (localityText) {
            parsed.streetAddress = cleanText(card.find('.street-address').first().text());
            const locality = splitLocality(localityText);
            parsed.city = locality.city;
            parsed.state = locality.state;
            parsed.postalCode = locality.postalCode;
        } else {
            // New-style card: one full address line (street + locality together).
            const split = splitFullAddressLine(
                cleanText(card.find('p.adr .street-address').first().text())
                ?? cleanText(card.find('p.adr').first().text())
                ?? cleanText(card.find('.street-address').first().text()),
            );
            parsed.streetAddress = split.street;
            const locality = splitLocality(split.locality);
            parsed.city = locality.city;
            parsed.state = locality.state;
            parsed.postalCode = locality.postalCode;
        }
        parsed.country = 'US';
        parsed.website = cleanText(card.find('a.track-visit-website').first().attr('href'))
            ?? cleanText(card.find('a.weblink-button').first().attr('href'));
        // A card can link back to its own directory page as the "website" — never expose that as a lead website.
        if (parsed.website && isSuperpagesUrl(parsed.website)) parsed.website = null;

        const ratingEl = card.find('.ratings .result-rating, .ratings .rating-stars, .result-rating').first();
        parsed.rating = ratingFromClassWords(ratingEl.attr('class'));
        // The card count can be the rating value itself ("5.0") — only a
        // parenthesized figure is a real review count.
        const countText = cleanText(card.find('.ratings .count, .ratings .rating-count').first().text());
        parsed.reviewCount = countText && /\(\s*[\d,]+\s*\)/.test(countText) ? parseNumber(countText) : null;

        const snippet = cleanText(card.find('.snippet .body').first().text());
        parsed.description = snippet ? snippet.replace(/^From Business:\s*/i, '') : null;

        const years = cleanText(card.find('.years-in-business .count strong').first().text())
            ?? cleanText(card.find('.years-in-business .count').first().text());
        parsed.yearsInBusiness = years ? parseNumber(years) : null;

        parsed.openStatus = cleanText(card.find('.open-status').first().text());

        // Card-level coordinates when the results carry them.
        try {
            const loc = JSON.parse(card.attr('data-loc') ?? 'null') as { lat?: unknown; lng?: unknown } | null;
            const lat = parseNumber(loc?.lat as number);
            const lng = parseNumber(loc?.lng as number);
            if (lat !== null && lng !== null) {
                parsed.latitude = lat;
                parsed.longitude = lng;
            }
        } catch {
            /* card carries no coordinates — detail pages still provide them */
        }

        businesses.push(parsed);
    });

    // "Showing 1-30 of 1496" in the results header, or "We found 1485 results".
    let totalCount: number | null = null;
    const headerText = $('.search-results-header').text() || $('body').text();
    const totalMatch = headerText.match(/We found\s+([\d,]+)/i)
        ?? headerText.match(/Showing\s+[\d-]+\s+of\s+([\d,]+)/i)
        ?? headerText.match(/of\s+([\d,]+)\b/);
    if (totalMatch) totalCount = parseNumber(totalMatch[1]);

    const hasMore = $('a.next').length > 0
        || $('a[href*="page="]').length > 0;

    return { businesses, totalCount, hasMore };
}

/* ── Business detail page ───────────────────────────────────── */

interface JsonLdLike {
    '@type'?: unknown;
    name?: unknown;
    description?: unknown;
    telephone?: unknown;
    url?: unknown;
    foundingDate?: unknown;
    address?: Record<string, unknown>;
    geo?: Record<string, unknown>;
    aggregateRating?: Record<string, unknown>;
    review?: unknown;
}

/** Decode a Cloudflare-protected address (data attribute or link fragment). */
function decryptProtectedHex(hex: string): string | null {
    try {
        const bytes = (hex.match(/.{1,2}/g) || []).map((b) => Number.parseInt(b, 16));
        if (bytes.length < 2 || bytes.some((b) => !Number.isFinite(b))) return null;
        const key = bytes[0]!;
        let out = '';
        for (let i = 1; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]! ^ key);
        const candidate = out.trim().toLowerCase();
        return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(candidate) ? candidate : null;
    } catch {
        return null;
    }
}

/** First heading that names the business (page furniture headings excluded). */
function headingName($: cheerio.CheerioAPI): string | null {
    const named = cleanText($('h1.business-name').first().text());
    if (named) return named;
    const headings = $('h1').map((_, el) => $(el).text()).get();
    for (const heading of headings) {
        const text = cleanText(heading);
        if (text && !/what'?s\s*nearby/i.test(text)) return text;
    }
    return null;
}

/** Strip the "Main - " / "Office - " style label prefixes on profile phones. */
function stripPhoneLabel(raw: string): string | null {
    const text = cleanText(raw);
    if (!text) return null;
    return cleanText(text.replace(/^[A-Za-z][A-Za-z .]*\s+-\s+/, '').replace(/\s+-\s*$/, ''));
}

function parseJsonLd(html: string): JsonLdLike | null {
    const blocks = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) ?? [];
    for (const block of blocks) {
        const body = block.replace(/^[\s\S]*?>/, '').replace(/<\/script>$/i, '');
        try {
            const parsed = JSON.parse(body) as JsonLdLike;
            const type = Array.isArray(parsed['@type']) ? parsed['@type'].join(' ') : String(parsed['@type'] ?? '');
            if (/LocalBusiness|Organization|Store|ProfessionalService|Plumber|HomeAndConstructionBusiness/i.test(type) && parsed.name) {
                return parsed;
            }
        } catch {
            /* malformed block — try the next one */
        }
    }
    return null;
}

export function parseBusinessDetail(html: string, url: string): ParsedBusiness {
    const $ = cheerio.load(html);
    const parsed = emptyParsed(url);
    const jsonLd = parseJsonLd(html);

    parsed.businessName = cleanText(jsonLd?.name as string)
        ?? headingName($)
        ?? cleanText($('.sales-info').first().text());

    parsed.description = cleanText($('p.general-info').first().text())
        ?? cleanText(jsonLd?.description as string)
        ?? cleanText($('.snippet .body').first().text())?.replace(/^From Business:\s*/i, '')
        ?? cleanText($('meta[itemprop="description"]').attr('content'))
        ?? cleanText($('meta[name="description"]').attr('content'));

    // A profile phone row can pack two numbers into one line — read each
    // span separately so "2128668868 - 212-866-8868" becomes two phones.
    const profilePhones = uniqueList(
        $('dd.all-phones p').map((_i, el) => {
            const spans = $(el).find('span');
            const parts = spans.length
                ? spans.map((_j, span) => $(span).text()).get()
                : [$(el).text()];
            return parts.map((part) => stripPhoneLabel(part) ?? '').join('\n');
        }).get().flatMap((text) => text.split('\n')),
    );
    const phone = cleanText(jsonLd?.telephone as string)
        ?? cleanText($('dd.all-phones p.primary-phone').first().text().replace(/^[A-Za-z][A-Za-z .]*\s+-\s+/, ''))
        ?? profilePhones[0]
        ?? cleanText($('#default-ctas a.phone .full').first().text())
        ?? cleanText($('.phone').first().text());
    parsed.phone = phone ? phone.replace(/^Phone:\s*/i, '') : null;

    parsed.extraPhones = uniqueList([
        ...profilePhones.slice(parsed.phone && profilePhones[0] === parsed.phone ? 1 : 0),
        ...$('.extra-phones p span').map((_i, el) => $(el).text().replace(/^Phone:\s*/i, '')).get(),
    ]).filter((extra) => extra !== parsed.phone);

    parsed.website = cleanText(jsonLd?.url as string)
        ?? cleanText($('a.website-link, a.website, a.weblink-button').first().attr('href'));
    if (parsed.website && isSuperpagesUrl(parsed.website)) parsed.website = null;

    const address = jsonLd?.address ?? {};
    parsed.streetAddress = cleanText(address.streetAddress as string);
    parsed.city = cleanText(address.addressLocality as string);
    parsed.state = cleanText(address.addressRegion as string);
    parsed.postalCode = cleanText(address.postalCode as string);
    parsed.country = cleanText(address.addressCountry as string) ?? 'US';
    if (!parsed.streetAddress && !parsed.city) {
        // Profile heading: street text plus a locality span.
        const addressHeading = $('h2.address').first();
        if (addressHeading.length) {
            const street = cleanText(addressHeading.clone().children().remove().end().text());
            const locality = splitLocality(cleanText(addressHeading.find('span').first().text()));
            if (street || locality.city) {
                parsed.streetAddress = street;
                parsed.city = locality.city;
                parsed.state = locality.state;
                parsed.postalCode = locality.postalCode;
            }
        }
        if (!parsed.streetAddress && !parsed.city) {
            const split = splitFullAddressLine(cleanText($('.address').first().text()));
            parsed.streetAddress = split.street;
            const locality = splitLocality(split.locality);
            parsed.city = locality.city;
            parsed.state = locality.state;
            parsed.postalCode = locality.postalCode;
        }
    }

    const geo = jsonLd?.geo ?? {};
    parsed.latitude = parseNumber(geo.latitude as number);
    parsed.longitude = parseNumber(geo.longitude as number);

    const aggregate = jsonLd?.aggregateRating ?? {};
    const rating = parseNumber(aggregate.ratingValue as number)
        ?? parseNumber(cleanText($('.rating-counter').first().text()))
        ?? ratingFromClassWords($('#listing-card .ratings .rating-stars, .ratings .rating-stars, .result-rating').first().attr('class'));
    // "zero stars" on the directory means unrated — never a real 0.0 average.
    parsed.rating = rating != null && rating > 0 ? rating : null;
    const totalReviewsText = cleanText($('.total-reviews').first().text());
    parsed.reviewCount = parseNumber(aggregate.reviewCount as number)
        ?? (totalReviewsText ? parseNumber(totalReviewsText) : null)
        ?? parseNumber(cleanText($('#listing-card .ratings .count, .ratings .count').first().text()));

    // Categories: the business's own header list first, then the full list.
    const primaryCategories = uniqueList(
        $('#listing-card .mobile-claimed-category .categories a, #listing-card .categories a, dt.categories + dd a').map((_i, el) => $(el).text()).get(),
    );
    const allCategories = uniqueList(
        $('#main-section .categories a, .categories a').map((_i, el) => $(el).text()).get(),
    );
    parsed.categories = primaryCategories.length ? uniqueList([...primaryCategories, ...allCategories]) : allCategories;

    parsed.claimed = $('#claimed').length > 0 ? true
        : $('.claimed').length > 0 ? true
            : null;

    const years = cleanText($('.years-in-business .count strong, .years-in-business .count').first().text());
    parsed.yearsInBusiness = years ? parseNumber(years) : null;
    if (!parsed.yearsInBusiness && jsonLd?.foundingDate) {
        const founded = Number.parseInt(String(jsonLd.foundingDate), 10);
        if (Number.isFinite(founded) && founded > 1800 && founded < 2100) {
            parsed.yearsInBusiness = Math.max(0, new Date().getFullYear() - founded);
        }
    }

    parsed.openStatus = cleanText($('.status-text').first().text());

    const hours: Record<string, string> = {};
    $('.open-details table tr, .hours table tr').each((_i, el) => {
        const day = cleanText($(el).find('.day-label, th').first().text())?.replace(/:$/, '') ?? null;
        const value = cleanText($(el).find('.day-hours, td').first().text());
        if (day && value) hours[day] = value;
    });
    parsed.hours = Object.keys(hours).length ? hours : null;

    parsed.payments = uniqueList(
        (cleanText($('.payment').first().text()) ?? '')
            .split(/[,;]/)
            .map((p) => p.trim())
            .filter((p) => p && !/^payment$/i.test(p)),
    );

    const socialUrls = uniqueList(
        $('.general-social-links a, .social-links a, a.twitter-link').map((_i, el) => $(el).attr('href') ?? '').get(),
    );
    parsed.socialUrls = socialUrls.filter((link) => /^https?:/i.test(link));
    parsed.socialLinks = flattenSocials(parsed.socialUrls);

    const protectedEmails = [...html.matchAll(/email-protection#([0-9a-fA-F]+)/g)]
        .map((m) => decryptProtectedHex(m[1]))
        .filter((email): email is string => email !== null);
    parsed.emails = uniqueList([
        ...[...html.matchAll(/mailto:([^"'?>\s]+)/gi)].map((m) => m[1]),
        ...protectedEmails,
    ]).filter((email) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email));

    return parsed;
}

const SOCIAL_MATCHERS: Array<[string, RegExp]> = [
    ['facebook', /(?:^|\.)facebook\.com|(?:^|\.)fb\.com/i],
    ['instagram', /(?:^|\.)instagram\.com/i],
    ['linkedin', /(?:^|\.)linkedin\.com/i],
    ['twitter', /(?:^|\.)twitter\.com|(?:^|\.)x\.com/i],
    ['youtube', /(?:^|\.)youtube\.com/i],
    ['tiktok', /(?:^|\.)tiktok\.com/i],
    ['pinterest', /(?:^|\.)pinterest\.com/i],
];

export function flattenSocials(urls: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const url of urls) {
        if (!url) continue;
        let host = '';
        try {
            host = new URL(url).hostname.toLowerCase();
        } catch {
            continue;
        }
        for (const [key, pattern] of SOCIAL_MATCHERS) {
            if (!out[key] && pattern.test(host)) out[key] = url.split('?')[0];
        }
    }
    return out;
}

/* ── Reviews ────────────────────────────────────────────────── */

export interface ParsedReview {
    reviewId: string | null;
    author: string | null;
    rating: number | null;
    date: string | null;
    text: string | null;
    provider: string | null;
    helpfulCount: number | null;
}

export interface ParsedReviewPage {
    reviews: ParsedReview[];
    businessName: string | null;
    businessId: string | null;
}

/** Profiles carry their public reviews inside the structured profile block. */
function parseStructuredReviews(html: string): ParsedReview[] {
    const reviews: ParsedReview[] = [];
    const blocks = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) ?? [];
    for (const block of blocks) {
        const body = block.replace(/^[\s\S]*?>/, '').replace(/<\/script>$/i, '');
        let parsed: JsonLdLike;
        try {
            parsed = JSON.parse(body) as JsonLdLike;
        } catch {
            continue;
        }
        const list = Array.isArray(parsed.review) ? parsed.review : parsed.review ? [parsed.review] : [];
        for (const entry of list) {
            if (!entry || typeof entry !== 'object') continue;
            const item = entry as Record<string, unknown>;
            const author = item.author;
            const authorName = typeof author === 'string'
                ? author
                : cleanText((author as Record<string, unknown> | null)?.name as string);
            const ratingBlock = item.reviewRating as Record<string, unknown> | null;
            const text = cleanText(item.reviewBody as string) ?? cleanText(item.description as string);
            const rating = parseNumber(ratingBlock?.ratingValue as number);
            if (!text && rating === null) continue;
            reviews.push({
                reviewId: null,
                author: authorName,
                rating,
                date: cleanText(item.datePublished as string),
                text,
                provider: null,
                helpfulCount: null,
            });
        }
        if (reviews.length) break;
    }
    return reviews;
}

export function parseReviewPage(html: string): ParsedReviewPage {
    const $ = cheerio.load(html);
    let reviews = parseStructuredReviews(html);

    if (!reviews.length) {
        const fallback: ParsedReview[] = [];
        $('.reviews-container article').each((_i, el) => {
            const article = $(el);
            const body = cleanText(article.find('.review-response p, .review-response').first().text());
            const rating = ratingFromClassWords(article.find('.rating-indicator, .rating-stars').first().attr('class'));
            if (!body && rating === null) return;

            const helpful = cleanText(article.find('.helpful-vote .count, .helpful-vote').first().text());
            fallback.push({
                reviewId: cleanText(article.attr('id')),
                author: cleanText(article.find('.author').first().text()),
                rating,
                date: cleanText(article.find('.date-posted span, .date-posted').first().text()),
                text: body,
                provider: cleanText(article.find('.attribution a, .attribution').first().text())?.replace(/^Provided by\s*/i, '') ?? null,
                helpfulCount: helpful ? parseNumber(helpful) : null,
            });
        });
        reviews = fallback;
    }

    const canonical = absoluteUrl($('link[rel="canonical"]').attr('href'));
    const businessId = cleanText($('#listing-card [data-ypid]').first().attr('data-ypid'))
        ?? (canonical ? businessIdFromUrl(canonical) : null);

    return {
        reviews,
        businessName: cleanText($('h1.business-name').first().text())
            ?? cleanText($('#listing-card h1.business-name, h1.business-name, h1').first().text()),
        businessId,
    };
}

export function parseReviews(html: string): ParsedReview[] {
    return parseReviewPage(html).reviews;
}

/* ── Record builders ────────────────────────────────────────── */

export interface RecordContext {
    featureType: FeatureType;
    position?: number | null;
    searchTerm?: string | null;
    searchLocation?: string | null;
    page?: number | null;
    detailsFetched?: boolean;
    leadEnriched?: boolean;
    emails?: string[];
    socialLinks?: Record<string, string>;
    socialUrls?: string[];
    extraPhones?: string[];
}

export function toBusinessRecord(parsed: ParsedBusiness, ctx: RecordContext): BusinessRecord {
    const socialLinks = Object.keys(ctx.socialLinks ?? {}).length ? ctx.socialLinks! : parsed.socialLinks;
    const socialUrls = (ctx.socialUrls?.length ? ctx.socialUrls : parsed.socialUrls) ?? [];
    const emails = uniqueList([...(parsed.emails ?? []), ...(ctx.emails ?? [])]);
    const categories = parsed.categories ?? [];
    const cityState = [parsed.city, parsed.state].filter(Boolean).join(', ');
    const cityStateZip = [cityState, parsed.postalCode].filter(Boolean).join(' ');

    return {
        featureType: ctx.featureType,
        scrapedAt: nowIso(),
        url: parsed.url,

        business_id: parsed.businessId,
        business_name: parsed.businessName,
        categories,
        primary_category: categories[0] ?? null,

        phone: canonicalPhone(parsed.phone),
        extra_phones: normalizePhoneList([...(parsed.extraPhones ?? []), ...(ctx.extraPhones ?? [])], parsed.phone),
        website: parsed.website,
        website_domain: domainFromUrl(parsed.website),
        emails,
        email: emails[0] ?? null,

        street_address: parsed.streetAddress,
        city: parsed.city,
        state: parsed.state,
        postal_code: parsed.postalCode,
        country: parsed.country ?? 'US',
        address_full: [parsed.streetAddress, cityStateZip].filter(Boolean).join(', ') || null,
        latitude: parsed.latitude,
        longitude: parsed.longitude,

        rating: parsed.rating,
        review_count: parsed.reviewCount,
        years_in_business: parsed.yearsInBusiness,
        claimed: parsed.claimed,
        open_status: parsed.openStatus,
        hours: parsed.hours,
        payments: parsed.payments,

        description: parsed.description,
        social_links: socialLinks,
        social_urls: socialUrls,

        sponsored: parsed.sponsored,
        position: ctx.position ?? null,
        search_term: ctx.searchTerm ?? null,
        search_location: ctx.searchLocation ?? null,
        page: ctx.page ?? null,
        detailsFetched: ctx.detailsFetched === true,
        leadEnriched: ctx.leadEnriched === true,
    };
}

export function toReviewRecord(
    review: ParsedReview,
    ctx: { url: string; businessId: string | null; businessName: string | null; position: number },
): BusinessReviewRecord {
    return {
        featureType: 'business_reviews',
        scrapedAt: nowIso(),
        url: ctx.url,
        business_id: ctx.businessId,
        business_name: ctx.businessName,
        review_id: review.reviewId,
        author: review.author,
        rating: review.rating,
        date: review.date,
        text: review.text,
        provider: review.provider,
        helpful_count: review.helpfulCount,
        position: ctx.position,
    };
}

/** Merge freshly parsed details into an existing search row (never a second row). */
export function mergeBusinessDetails(base: BusinessRecord, detail: ParsedBusiness): BusinessRecord {
    const merged = toBusinessRecord(detail, {
        featureType: base.featureType,
        position: base.position,
        searchTerm: base.search_term,
        searchLocation: base.search_location,
        page: base.page,
        detailsFetched: true,
        leadEnriched: base.leadEnriched,
        emails: base.emails,
        socialLinks: Object.keys(base.social_links).length ? base.social_links : undefined,
        socialUrls: base.social_urls,
        extraPhones: base.extra_phones,
    });

    // Directory pages sometimes drop fields the search card carried — keep both.
    const phone = merged.phone ?? base.phone;
    return {
        ...merged,
        business_id: base.business_id ?? merged.business_id,
        business_name: base.business_name ?? merged.business_name,
        phone,
        extra_phones: normalizePhoneList([...merged.extra_phones, ...base.extra_phones], phone),
        website: merged.website ?? base.website,
        website_domain: domainFromUrl(merged.website ?? base.website),
        categories: merged.categories.length ? merged.categories : base.categories,
        primary_category: (merged.categories.length ? merged.categories : base.categories)[0] ?? null,
        rating: merged.rating ?? base.rating,
        review_count: merged.review_count ?? base.review_count,
        description: merged.description ?? base.description,
        hours: merged.hours ?? base.hours,
        payments: merged.payments.length ? merged.payments : base.payments,
        emails: uniqueList([...base.emails, ...merged.emails]),
        email: uniqueList([...base.emails, ...merged.emails])[0] ?? null,
        social_links: Object.keys(merged.social_links).length ? merged.social_links : base.social_links,
        social_urls: merged.social_urls.length ? merged.social_urls : base.social_urls,
        sponsored: base.sponsored,
        detailsFetched: true,
    };
}

/** Merge lead enrichment (website emails/socials) into an existing row. */
export function mergeLeadDetails(
    base: BusinessRecord,
    enrichment: { emails: string[]; socialUrls: string[]; socialLinks: Record<string, string>; extraPhones: string[] },
): BusinessRecord {
    const emails = uniqueList([...base.emails, ...enrichment.emails]);
    const socialUrls = uniqueList([...base.social_urls, ...enrichment.socialUrls]);
    const socialLinks = { ...enrichment.socialLinks, ...base.social_links };
    return {
        ...base,
        emails,
        email: emails[0] ?? null,
        social_urls: socialUrls,
        social_links: socialLinks,
        extra_phones: normalizePhoneList([...base.extra_phones, ...enrichment.extraPhones], base.phone),
        leadEnriched: true,
    };
}
