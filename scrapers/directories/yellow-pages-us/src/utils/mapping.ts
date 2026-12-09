/**
 * Parsing + record mapping for YellowPages business data.
 * Pure functions — the network layer lives in yellowpagesClient.ts.
 */
import * as cheerio from 'cheerio';
import type { FeatureType, BusinessRecord, BusinessReviewRecord } from '../types.js';

export const YELLOWPAGES_BASE = 'https://www.yellowpages.com';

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
 * YellowPages expresses star ratings as words on the star element:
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
        return new URL(value, YELLOWPAGES_BASE).toString();
    } catch {
        return null;
    }
}

/** Business ID is the numeric suffix of the URL (or the card's data attribute). */
export function businessIdFromUrl(url: string): string | null {
    const match = url.match(/-(\d{6,})(?:[/?#]|$)/);
    return match ? match[1] : null;
}

export function isYellowPagesUrl(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'yellowpages.com' || host.endsWith('.yellowpages.com');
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

export function parseSearchResults(html: string, options: { includeSponsored?: boolean } = {}): ParsedSearchResult {
    const $ = cheerio.load(html);
    const businesses: ParsedBusiness[] = [];

    $('.search-results .result').each((_, el) => {
        const card = $(el);
        const sponsored = card.closest('.center-ads, .search-results.ads').length > 0;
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
        parsed.businessId = rawId || null;

        parsed.categories = uniqueList(
            card.find('.categories a').map((_i, c) => $(c).text()).get(),
        );
        parsed.phone = cleanText(card.find('.phones.phone.primary').first().text())
            ?? cleanText(card.find('.phone').first().text());
        parsed.streetAddress = cleanText(card.find('.street-address').first().text());
        const locality = splitLocality(cleanText(card.find('.locality').first().text()));
        parsed.city = locality.city;
        parsed.state = locality.state;
        parsed.postalCode = locality.postalCode;
        parsed.country = 'US';
        parsed.website = cleanText(card.find('a.track-visit-website').first().attr('href'));
        // A card can link back to its own directory page as the "website" — never expose that as a lead website.
        if (parsed.website && isYellowPagesUrl(parsed.website)) parsed.website = null;

        const ratingEl = card.find('.ratings .result-rating, .ratings .rating-stars, .result-rating').first();
        parsed.rating = ratingFromClassWords(ratingEl.attr('class'));
        const countText = cleanText(card.find('.ratings .count, .ratings .rating-count').first().text());
        parsed.reviewCount = countText ? parseNumber(countText) : null;

        const snippet = cleanText(card.find('.snippet .body').first().text());
        parsed.description = snippet ? snippet.replace(/^From Business:\s*/i, '') : null;

        const years = cleanText(card.find('.years-in-business .count strong').first().text());
        parsed.yearsInBusiness = years ? parseNumber(years) : null;

        parsed.openStatus = cleanText(card.find('.open-status').first().text());

        businesses.push(parsed);
    });

    // "Showing 1-30 of 1496" in the results header.
    let totalCount: number | null = null;
    const totalMatch = ($('.search-results-header').text() || $('body').text()).match(/of\s+([\d,]+)\b/);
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
        ?? cleanText($('h1.business-name, h1').first().text())
        ?? cleanText($('.sales-info').first().text());

    parsed.description = cleanText(jsonLd?.description as string)
        ?? cleanText($('.snippet .body').first().text())?.replace(/^From Business:\s*/i, '')
        ?? cleanText($('meta[name="description"]').attr('content'));

    const phone = cleanText(jsonLd?.telephone as string)
        ?? cleanText($('#default-ctas a.phone .full').first().text())
        ?? cleanText($('.phone').first().text());
    parsed.phone = phone ? phone.replace(/^Phone:\s*/i, '') : null;

    parsed.extraPhones = uniqueList(
        $('.extra-phones p span').map((_i, el) => $(el).text().replace(/^Phone:\s*/i, '')).get(),
    ).filter((extra) => extra !== parsed.phone);

    parsed.website = cleanText(jsonLd?.url as string)
        ?? cleanText($('a.website-link, a.website').first().attr('href'));
    if (parsed.website && isYellowPagesUrl(parsed.website)) parsed.website = null;

    const address = jsonLd?.address ?? {};
    parsed.streetAddress = cleanText(address.streetAddress as string);
    parsed.city = cleanText(address.addressLocality as string);
    parsed.state = cleanText(address.addressRegion as string);
    parsed.postalCode = cleanText(address.postalCode as string);
    parsed.country = cleanText(address.addressCountry as string) ?? 'US';
    if (!parsed.streetAddress && !parsed.city) {
        const rawAddress = cleanText($('.address').first().text());
        if (rawAddress) {
            const split = rawAddress.match(/^(.*?)([A-Z][a-zA-Z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)$/);
            if (split) {
                parsed.streetAddress = cleanText(split[1]);
                const locality = splitLocality(cleanText(split[2]));
                parsed.city = locality.city;
                parsed.state = locality.state;
                parsed.postalCode = locality.postalCode;
            }
        }
    }

    const geo = jsonLd?.geo ?? {};
    parsed.latitude = parseNumber(geo.latitude as number);
    parsed.longitude = parseNumber(geo.longitude as number);

    const aggregate = jsonLd?.aggregateRating ?? {};
    const rating = parseNumber(aggregate.ratingValue as number)
        ?? ratingFromClassWords($('#listing-card .ratings .rating-stars, .ratings .rating-stars').first().attr('class'));
    // "zero stars" on the directory means unrated — never a real 0.0 average.
    parsed.rating = rating != null && rating > 0 ? rating : null;
    parsed.reviewCount = parseNumber(aggregate.reviewCount as number)
        ?? parseNumber(cleanText($('#listing-card .ratings .count, .ratings .count').first().text()));

    // Categories: the business's own header list first, then the full list.
    const primaryCategories = uniqueList(
        $('#listing-card .mobile-claimed-category .categories a, #listing-card .categories a').map((_i, el) => $(el).text()).get(),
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

    parsed.emails = uniqueList(
        [...html.matchAll(/mailto:([^"'?>\s]+)/gi)].map((m) => m[1]),
    ).filter((email) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email));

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

export function parseReviewPage(html: string): ParsedReviewPage {
    const $ = cheerio.load(html);
    const reviews: ParsedReview[] = [];

    $('.reviews-container article').each((_i, el) => {
        const article = $(el);
        const body = cleanText(article.find('.review-response p, .review-response').first().text());
        const rating = ratingFromClassWords(article.find('.rating-indicator, .rating-stars').first().attr('class'));
        if (!body && rating === null) return;

        const helpful = cleanText(article.find('.helpful-vote .count, .helpful-vote').first().text());
        reviews.push({
            reviewId: cleanText(article.attr('id')),
            author: cleanText(article.find('.author').first().text()),
            rating,
            date: cleanText(article.find('.date-posted span, .date-posted').first().text()),
            text: body,
            provider: cleanText(article.find('.attribution a, .attribution').first().text())?.replace(/^Provided by\s*/i, '') ?? null,
            helpfulCount: helpful ? parseNumber(helpful) : null,
        });
    });

    const canonical = absoluteUrl($('link[rel="canonical"]').attr('href'));
    const businessId = cleanText($('#listing-card [data-ypid]').first().attr('data-ypid'))
        ?? (canonical ? businessIdFromUrl(canonical) : null);

    return {
        reviews,
        businessName: cleanText($('#listing-card h1.business-name, h1.business-name, h1').first().text()),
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
