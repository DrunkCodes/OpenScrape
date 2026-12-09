/**
 * Parsing + record mapping for Citysearch business data.
 * Pure functions — the network layer lives in citysearchClient.ts.
 */
import type { FeatureType, BusinessRecord, BusinessReviewRecord } from '../types.js';

export const CITYSEARCH_BASE = 'https://www.citysearch.com';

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
        return new URL(value, CITYSEARCH_BASE).toString();
    } catch {
        return null;
    }
}

/** Business ID is the numeric /profile/<id> segment. */
export function businessIdFromUrl(url: string): string | null {
    const match = url.match(/\/profile\/(?:video\/)?(\d+)/i) ?? url.match(/(\d{5,})(?:[/?#]|$)/);
    return match ? match[1] : null;
}

export function isCitysearchUrl(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'citysearch.com' || host.endsWith('.citysearch.com');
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

/* ── Search items (GraphQL distributionSearch) ──────────────── */

export interface GraphqlSearchItem {
    importedListing?: {
        importedListing?: Record<string, unknown>;
        images?: Array<Record<string, unknown>> | null;
    };
}

function strField(obj: Record<string, unknown>, key: string): string | null {
    return s(obj[key]);
}

export function parseSearchItems(items: GraphqlSearchItem[]): ParsedSearchResult {
    const businesses: ParsedBusiness[] = [];
    for (const item of items) {
        const inner = item?.importedListing?.importedListing as Record<string, unknown> | undefined;
        if (!inner) continue;
        const id = inner.importedListingId != null ? String(inner.importedListingId) : null;
        const url = id ? `${CITYSEARCH_BASE}/profile/${id}` : CITYSEARCH_BASE;
        const parsed = emptyParsed(url);
        parsed.businessId = id;
        parsed.businessName = strField(inner, 'listingName');
        parsed.phone = canonicalPhone(strField(inner, 'organicPhone'));
        parsed.streetAddress = strField(inner, 'street1')
            ?? ([strField(inner, 'street1'), strField(inner, 'street2')].filter(Boolean).join(', ') || null);
        parsed.city = strField(inner, 'city');
        parsed.state = strField(inner, 'stateOrProvince');
        parsed.postalCode = strField(inner, 'postalCode');
        parsed.country = 'US';
        const services = Array.isArray(inner.services) ? inner.services as Array<Record<string, unknown>> : [];
        parsed.categories = uniqueList(services.map((x) => String(x.name ?? '')).filter(Boolean));
        if (!parsed.businessName) continue;
        businesses.push(parsed);
    }
    return { businesses, totalCount: null, hasMore: false };
}

/* ── Business detail (profile places v2) ────────────────────── */

export function parseDetailJson(detail: Record<string, unknown>, url: string): ParsedBusiness {
    const parsed = emptyParsed(url);
    parsed.businessName = s(detail.name);
    const address = (detail.address ?? {}) as Record<string, unknown>;
    parsed.streetAddress = s(address.street);
    parsed.city = s(address.city);
    parsed.state = s(address.state);
    parsed.postalCode = s(address.postal_code);
    parsed.country = 'US';
    parsed.latitude = parseNumber(address.latitude);
    parsed.longitude = parseNumber(address.longitude);

    const contact = (detail.contact_info ?? {}) as Record<string, unknown>;
    parsed.phone = canonicalPhone(s(contact.display_phone));

    const urls = (detail.urls ?? {}) as Record<string, unknown>;
    const website = s(urls.website_url);
    parsed.website = website && !isCitysearchUrl(website) ? website : null;
    if (!parsed.url || parsed.url === CITYSEARCH_BASE) {
        const profile = s(urls.profile_url);
        if (profile) parsed.url = profile;
    }
    const socialMedia = contact.social_media;
    if (typeof socialMedia === 'string' && socialMedia) {
        parsed.socialUrls = uniqueList([socialMedia]).filter((l) => /^https?:/i.test(l));
        parsed.socialLinks = flattenSocials(parsed.socialUrls);
    }

    const cats = Array.isArray(detail.categories) ? detail.categories as Array<Record<string, unknown>> : [];
    parsed.categories = uniqueList(cats.map((c) => String(c.name ?? '')).filter(Boolean));

    const hoursRaw = s(detail.business_hours);
    if (hoursRaw) {
        parsed.hours = { hours: hoursRaw };
        parsed.openStatus = hoursRaw.length <= 80 ? hoursRaw : null;
    }
    parsed.description = cleanText(s(detail.teaser));
    parsed.yearsInBusiness = parseNumber(detail.years_in_business);
    parsed.claimed = typeof detail.claimed === 'boolean' ? detail.claimed : null;
    const reviewInfo = detail.review_info as Record<string, unknown> | undefined;
    if (reviewInfo) {
        parsed.rating = parseNumber(reviewInfo.rating ?? reviewInfo.average_rating);
        parsed.reviewCount = parseNumber(reviewInfo.count ?? reviewInfo.review_count ?? reviewInfo.total);
    }
    const id = detail.id ?? detail.listingId ?? (detail as Record<string, unknown>).imported_listing_id;
    if (id != null) parsed.businessId = String(id);
    return parsed;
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

export function parseReviewsJson(payload: unknown, businessId: string | null): ParsedReviewPage {
    const reviews: ParsedReview[] = [];
    const list = Array.isArray(payload)
        ? payload
        : (payload as Record<string, unknown>)?.[businessId ?? ''] as unknown;
    const arr = Array.isArray(list) ? list as Array<Record<string, unknown>> : [];
    for (const r of arr) {
        const text = cleanText(s(r.body));
        const rating = parseNumber(r.score) ?? parseNumber(r.rating);
        if (!text && rating === null) continue;
        reviews.push({
            reviewId: r.review_id != null ? String(r.review_id) : (r.hash != null ? String(r.hash) : null),
            author: s(r.creator) ?? s(r.author),
            rating: rating != null && rating > 0 ? rating : null,
            date: s(r.created_date) ?? s(r.date),
            text,
            provider: s(r.attribution_source) ?? s(r.attribution_text),
            helpfulCount: parseNumber(r.helpful_count),
        });
    }
    return { reviews, businessName: null, businessId };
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
