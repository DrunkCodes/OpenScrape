/**
 * DOM parsers for directory list pages and business profile pages.
 * Input is the rendered page markup; output is plain records. Parsing is
 * defensive — pages vary by listing, so every field is optional except the
 * profile URL.
 */
import * as cheerio from 'cheerio';
import type { BusinessRecord, BusinessReview } from '../types.js';

export interface ListingCard {
    name: string;
    profileUrl: string;
    businessId?: string;
    phone?: string;
    street?: string;
    suburb?: string;
    state?: string;
    postcode?: string;
}

export function absoluteUrl(href: string): string {
    const trimmed = href.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://www.truelocal.com.au${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

/** Trailing numeric id in `/tlp/<slug>-<id>` profile URLs. */
export function extractBusinessId(profileUrl: string): string | undefined {
    const match = profileUrl.match(/\/tlp\/.+-(\d+)\/?(?:[?#]|$)/i) ?? profileUrl.match(/-(\d+)\/?(?:[?#]|$)/);
    return match?.[1];
}

interface LdAddress {
    streetAddress?: string;
    addressLocality?: string;
    addressRegion?: string;
    postalCode?: string;
    addressCountry?: string;
}

interface LdBusiness {
    '@type'?: string;
    name?: string;
    url?: string;
    telephone?: string;
    address?: LdAddress;
}

/** Collect every decoded JSON-LD block on the page. */
function readJsonLd($: cheerio.CheerioAPI): unknown[] {
    const out: unknown[] = [];
    $('script[type="application/ld+json"]').each((_, el) => {
        const text = $(el).text().trim();
        if (!text) return;
        try {
            out.push(JSON.parse(text));
        } catch {
            /* some pages embed concatenated blocks — ignore undecodable ones */
        }
    });
    return out;
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [value];
}

function isBusinessNode(node: unknown): node is LdBusiness {
    if (!node || typeof node !== 'object') return false;
    const t = (node as { '@type'?: unknown })['@type'];
    const types = Array.isArray(t) ? t : [t];
    return types.some((x) => typeof x === 'string' && /localbusiness|business|organization|store/i.test(x));
}

/**
 * Parse a directory list page. The page embeds one structured block per
 * listed business (name, profile link, address, phone) — that is the anchor.
 */
export function parseListingHtml(html: string): ListingCard[] {
    const $ = cheerio.load(html);
    const cards = new Map<string, ListingCard>();

    for (const block of readJsonLd($)) {
        for (const node of asArray(block)) {
            if (!isBusinessNode(node)) continue;
            const rawUrl = typeof node.url === 'string' ? node.url : '';
            if (!rawUrl) continue;
            const profileUrl = absoluteUrl(rawUrl);
            if (!/\/tlp\//i.test(profileUrl)) continue;
            if (cards.has(profileUrl)) continue;
            const address = node.address && typeof node.address === 'object' ? node.address : {};
            cards.set(profileUrl, {
                name: typeof node.name === 'string' ? node.name.trim() : 'Unknown',
                profileUrl,
                businessId: extractBusinessId(profileUrl),
                phone: typeof node.telephone === 'string' ? node.telephone.trim() : undefined,
                street: typeof address.streetAddress === 'string' ? address.streetAddress.trim() : undefined,
                suburb: typeof address.addressLocality === 'string' ? address.addressLocality.trim() : undefined,
                state: typeof address.addressRegion === 'string' ? address.addressRegion.trim() : undefined,
                postcode: typeof address.postalCode === 'string' ? address.postalCode.trim() : undefined,
            });
        }
    }

    return [...cards.values()].filter((c) => c.name && c.name !== 'Unknown');
}

export function decodeEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, code) => {
            const n = Number.parseInt(code as string, 10);
            return Number.isFinite(n) ? String.fromCharCode(n) : _;
        });
}

export interface ProfileDetails {
    name?: string;
    phone?: string;
    website?: string;
    email?: string;
    street?: string;
    suburb?: string;
    state?: string;
    postcode?: string;
    country?: string;
    lat?: number;
    lng?: number;
    categories?: string[];
    primaryCategory?: string;
    description?: string;
    ratingValue?: number;
    reviewCount?: number;
    openingHours?: string;
    image?: string;
    reviews?: BusinessReview[];
}

/** True when the markup is a block/challenge page rather than real content. */
export function looksBlocked(html: string, title: string): boolean {
    if (/just a moment|attention required|access denied|captcha/i.test(title)) return true;
    return html.length < 8000 && /attention required|just a moment/i.test(html);
}

function cleanText(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
}

function firstExternalWebsite($: cheerio.CheerioAPI): string | undefined {
    const found = new Set<string>();
    $('a[href]').each((_, el) => {
        const href = ($(el).attr('href') || '').trim();
        if (!/^https?:\/\//i.test(href)) return;
        if (/truelocal|ypcdn|yellow\.com|thryv|google|facebook|instagram|linkedin|twitter|x\.com|youtube|tripadvisor|cdn-|cloudflare|googletag/i.test(href)) return;
        found.add(href);
    });
    return [...found][0];
}

function mailtoEmail($: cheerio.CheerioAPI): string | undefined {
    let email: string | undefined;
    $('a[href^="mailto:"]').each((_, el) => {
        const href = ($(el).attr('href') || '').replace(/^mailto:/i, '').split('?')[0]!.trim();
        if (href && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(href) && !email) email = href;
    });
    if (email) return email;
    // Some profiles render the address as text near a "mail" affordance.
    const bodyText = $('body').text();
    const match = bodyText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    const candidate = match?.[0];
    if (candidate && !/example\.com|truelocal|yellow\.com|sentry/i.test(candidate)) return candidate;
    return undefined;
}

function openingHoursText($: cheerio.CheerioAPI): string | undefined {
    const parts: string[] = [];
    $('[class*="hour" i], [class*="opening" i]').each((_, el) => {
        const text = cleanText($(el).text());
        if (text && text.length < 600 && !parts.includes(text)) parts.push(text);
    });
    const joined = parts.join(' | ').slice(0, 1000);
    return joined || undefined;
}

function descriptionText($: cheerio.CheerioAPI): string | undefined {
    const meta = ($('meta[name="description"]').attr('content') || '').trim();
    let about = '';
    $('[class*="about" i] p, [class*="description" i] p, [id*="about" i] p').each((_, el) => {
        const text = cleanText($(el).text());
        if (text.length > 40) about += `${text} `;
    });
    const combined = (about.trim() || meta).slice(0, 2000);
    return combined || undefined;
}

function categoryFromBreadcrumbs($: cheerio.CheerioAPI): { categories: string[]; primary?: string } {
    const crumbs: string[] = [];
    $('[class*="breadcrumb" i] a, nav[aria-label*="breadcrumb" i] a').each((_, el) => {
        const text = cleanText($(el).text());
        if (text && !/^(home|australia)$/i.test(text) && !crumbs.includes(text)) crumbs.push(text);
    });
    // Last crumb is the most specific category (e.g. Home > VIC > Melbourne > Cafes).
    const tail = crumbs.filter((c) => !/^(vic|nsw|qld|sa|wa|tas|nt|act)$/i.test(c) && !/melbourne|sydney|brisbane|perth|adelaide|hobart|darwin|canberra/i.test(c));
    const primary = tail[tail.length - 1] ?? crumbs[crumbs.length - 1];
    return { categories: tail.length ? tail : crumbs, primary };
}

/**
 * Parse a business profile page into enrichment fields. Reviews embedded on
 * the profile are kept too (capped by the caller).
 */
export function parseProfileHtml(html: string, maxReviews: number): ProfileDetails {
    const $ = cheerio.load(html);
    const details: ProfileDetails = {};

    for (const block of readJsonLd($)) {
        for (const node of asArray(block)) {
            if (!node || typeof node !== 'object') continue;
            const rec = node as Record<string, unknown>;
            if (!isBusinessNode(node)) continue;
            if (typeof rec.name === 'string' && !details.name) details.name = decodeEntities(rec.name.trim());
            const address = (rec.address as LdAddress | undefined) ?? {};
            if (typeof address.streetAddress === 'string') details.street ??= address.streetAddress.trim();
            if (typeof address.addressLocality === 'string') details.suburb ??= address.addressLocality.trim();
            if (typeof address.addressRegion === 'string') details.state ??= address.addressRegion.trim();
            if (typeof address.postalCode === 'string') details.postcode ??= address.postalCode.trim();
            if (typeof address.addressCountry === 'string') details.country ??= address.addressCountry.trim();
            const geo = rec.geo as { latitude?: unknown; longitude?: unknown } | undefined;
            if (geo && typeof geo.latitude === 'number') details.lat ??= geo.latitude;
            if (geo && typeof geo.longitude === 'number') details.lng ??= geo.longitude;
            if (typeof rec.telephone === 'string' && !details.phone) details.phone = rec.telephone.trim();
            const image = rec.image as { url?: unknown } | string | undefined;
            if (!details.image) {
                if (typeof image === 'string') details.image = image;
                else if (image && typeof image.url === 'string' && !/default-thumbnail/i.test(image.url)) details.image = image.url;
            }
            const agg = rec.aggregateRating as { ratingValue?: unknown; reviewCount?: unknown } | undefined;
            if (agg) {
                const rating = Number(agg.ratingValue);
                if (Number.isFinite(rating) && details.ratingValue === undefined) details.ratingValue = rating;
                const count = Number(agg.reviewCount);
                if (Number.isFinite(count) && details.reviewCount === undefined) details.reviewCount = Math.round(count);
            }
            const hours = rec.openingHoursSpecification ?? rec.openingHours;
            if (hours && !details.openingHours) {
                details.openingHours = (Array.isArray(hours) ? hours.map((h) => JSON.stringify(h)) : [String(hours)]).join(' | ').slice(0, 1000);
            }
            const reviews = rec.review;
            if (reviews && !details.reviews) {
                details.reviews = asArray(reviews)
                    .slice(0, Math.max(1, maxReviews))
                    .map((r) => {
                        const rr = (r as Record<string, unknown>) ?? {};
                        const author = rr.author as { name?: unknown } | string | undefined;
                        return {
                            author: typeof author === 'string' ? author : typeof author?.name === 'string' ? author.name : undefined,
                            rating: Number.isFinite(Number(rr.reviewRating ?? (rr as { rating?: unknown }).rating))
                                ? Number(rr.reviewRating ?? (rr as { rating?: unknown }).rating)
                                : undefined,
                            reviewBody: typeof rr.reviewBody === 'string' ? rr.reviewBody.slice(0, 2000) : undefined,
                            datePublished: typeof rr.datePublished === 'string' ? rr.datePublished : undefined,
                        } satisfies BusinessReview;
                    })
                    .filter((r) => r.author || r.reviewBody || typeof r.rating === 'number');
            }
        }
    }

    const tel = ($('a[href^="tel:"]').first().attr('href') || '').replace(/^tel:/i, '').trim();
    if (tel) details.phone ??= tel;
    details.website ??= firstExternalWebsite($);
    details.email ??= mailtoEmail($);
    details.openingHours ??= openingHoursText($);
    details.description ??= descriptionText($);
    const { categories, primary } = categoryFromBreadcrumbs($);
    if (categories.length) details.categories ??= categories;
    if (primary) details.primaryCategory ??= primary;

    return details;
}

/** Merge enrichment into a card row in place (never drops the row). */
export function mergeRecord(base: BusinessRecord, details: ProfileDetails, maxReviews: number): BusinessRecord {
    const merged: BusinessRecord = { ...base };
    if (details.phone) merged.phone = details.phone;
    if (details.website) merged.website = details.website;
    if (details.email) merged.email = details.email;
    if (details.street) merged.street = details.street;
    if (details.suburb) merged.suburb = details.suburb;
    if (details.state) merged.state = details.state;
    if (details.postcode) merged.postcode = details.postcode;
    if (details.country) merged.country = details.country;
    if (typeof details.lat === 'number') merged.lat = details.lat;
    if (typeof details.lng === 'number') merged.lng = details.lng;
    if (details.categories?.length) merged.categories = details.categories;
    if (details.primaryCategory) merged.primaryCategory = details.primaryCategory;
    if (details.description) merged.description = details.description;
    if (typeof details.ratingValue === 'number') merged.ratingValue = details.ratingValue;
    if (typeof details.reviewCount === 'number') merged.reviewCount = details.reviewCount;
    if (details.openingHours) merged.openingHours = details.openingHours;
    if (details.image) merged.image = details.image;
    if (details.reviews?.length) {
        merged.reviews = details.reviews.slice(0, Math.max(1, maxReviews));
        merged.reviewsReturned = merged.reviews.length;
    }
    const parts = [merged.street, merged.suburb, merged.state, merged.postcode].filter(Boolean);
    if (parts.length) merged.fullAddress = parts.join(', ');
    return merged;
}
