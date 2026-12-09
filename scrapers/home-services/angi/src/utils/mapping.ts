/**
 * Page readers for the pro directory: trade index, trade + city result pages,
 * business profiles, and the review list. CSS-module class hashes change
 * between deploys, so every selector matches on the stable class prefix.
 *
 * No raw source payloads are ever attached to a row.
 */
import * as cheerio from 'cheerio';
import type { FaqEntry, ProRecord, ReviewBreakdownEntry, ReviewRecord } from '../types.js';
import { absoluteUrl, extractProId } from './slugs.js';

const PROFILE_LINK_RE = /href="(\/companylist\/us\/[^"?#]*-reviews-\d+\.htm)"/g;

function decode(value: string): string {
    return String(value || '')
        .replace(/&#x27;|&#39;|&apos;/g, "'")
        .replace(/&quot;|&#34;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function numberFrom(value: string | undefined | null): number | null {
    if (!value) return null;
    const match = String(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
}

function stripServingArea(value: string): string {
    return decode(value)
        .replace(/^serving\s+/i, '')
        .replace(/\s+and surrounding areas?\.?$/i, '')
        .replace(/\s*,\s*$/, '')
        .trim();
}

/** Pull the `application/ld+json` blocks out of a page. */
function jsonLdBlocks(html: string): Array<Record<string, unknown>> {
    const blocks: Array<Record<string, unknown>> = [];
    const pattern = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html))) {
        try {
            const parsed = JSON.parse(match[1]) as unknown;
            if (parsed && typeof parsed === 'object') blocks.push(parsed as Record<string, unknown>);
        } catch {
            /* a malformed block never fails the run */
        }
    }
    return blocks;
}

// ---------------------------------------------------------------------------
// Trade index
// ---------------------------------------------------------------------------

export interface CatalogueEntry {
    slug: string;
    label: string;
}

/** Every trade the directory publishes, read from its own index page. */
export function parseCategoryIndex(html: string): CatalogueEntry[] {
    const $ = cheerio.load(html);
    const bySlug = new Map<string, CatalogueEntry>();
    $('a[href*="/nearme/"]').each((_, element) => {
        const href = $(element).attr('href') || '';
        const slug = href.match(/\/nearme\/([a-z0-9-]+)\/?/)?.[1];
        if (!slug) return;
        const label = decode($(element).text());
        if (!label || label.length > 60) return;
        if (!bySlug.has(slug)) bySlug.set(slug, { slug, label });
    });
    return [...bySlug.values()];
}

// ---------------------------------------------------------------------------
// Trade + city result page
// ---------------------------------------------------------------------------

interface CardFields {
    name: string;
    profileUrl: string;
    proId: string | null;
    rating: number | null;
    reviewCount: number | null;
    services: string[];
    areaServed: string | null;
    badges: string[];
    amenities: Record<string, string>;
    inBusinessSince: number | null;
    responseTime: string | null;
    homeownerRecommendation: number | null;
    recentQuoteRequests: number | null;
    reviewSnippet: string | null;
    logoUrl: string | null;
    images: string[];
}

function cardFromHtml($: cheerio.CheerioAPI, card: cheerio.Cheerio<any>): CardFields | null {
    const anchor = card.find('a[data-snowplow-component-key="Pro Card"], a[href*="-reviews-"]').first();
    const href = anchor.attr('href') || '';
    const profileUrl = absoluteUrl(href.split('?')[0]);
    if (!profileUrl || !/-reviews-\d+\.htm/i.test(profileUrl)) return null;

    // The name element carries the CSS-module hash suffix, which keeps it
    // apart from the surrounding name/rating wrapper.
    const name =
        decode(card.find('[class*="businessName__"]').first().text()) ||
        decode((anchor.attr('aria-label') || '').replace(/\s*profile\s*\(opens in new tab\)\s*$/i, '')) ||
        decode(anchor.attr('data-snowplow-component-text') || '');
    if (!name) return null;

    const rating =
        numberFrom(card.find('[class*="RatingsLockup_ratingNumber"]').first().text()) ??
        numberFrom(card.find('[aria-label^="Rating:"]').first().attr('aria-label'));

    const reviewCount =
        numberFrom(card.find('[class*="Ratings_reviewsText"]').first().text()) ??
        numberFrom(card.find('[class*="RatingsLockup_reviewCount"]').first().text());

    const services: string[] = [];
    card.find('[class*="ServicesOffered_service"]').each((_, element) => {
        const service = decode($(element).text());
        if (service && !services.includes(service)) services.push(service);
    });

    const areaServed = stripServingArea(card.find('[class*="Availability_servingArea"]').first().text()) || null;

    const badges: string[] = [];
    card.find('[data-testid^="safety-attribute-"]').each((_, element) => {
        const value = decode($(element).text());
        if (value && !badges.includes(value)) badges.push(value);
    });

    const amenities: Record<string, string> = {};
    let inBusinessSince: number | null = null;
    card.find('[data-testid^="amenity-"]').each((_, element) => {
        const raw = decode($(element).text());
        if (!raw) return;
        const year = raw.match(/in business since\s*(\d{4})/i)?.[1];
        if (year) {
            inBusinessSince = Number(year);
            amenities.inBusinessSince = year;
            return;
        }
        // Title-cased so a card amenity and the same amenity on the profile
        // collapse into one entry instead of appearing twice.
        amenities[raw.replace(/\b[a-z]/g, (character) => character.toUpperCase())] = 'Yes';
    });

    // Response signals
    let responseTime: string | null = null;
    let homeownerRecommendation: number | null = null;
    let recentQuoteRequests: number | null = null;
    card.find('[class*="ResponseAttributes_attribute"]').each((_, element) => {
        const $element = $(element);
        const label = decode($element.find('[class*="ResponseAttributes_label"]').first().text());
        const value = decode(
            $element.find('[class*="ResponseAttributes_valueDefault"], [class*="ResponseAttributes_valueGreen"]').first().text(),
        );
        if (/^response time$/i.test(label) && value) responseTime = value;
        if (/^recommended by$/i.test(label) && value) homeownerRecommendation = numberFrom(value);
    });
    const localsCount = numberFrom(card.find('[class*="ResponseAttributes_localsCount"]').first().text());
    if (localsCount != null) recentQuoteRequests = localsCount;

    const reviewSnippet = decode(card.find('[class*="ShowMore_comment"]').first().text()).replace(/^"|"$/g, '') || null;

    const logoUrl = card.find('[class*="BusinessProfileCard_photo"] img').first().attr('src') || null;
    const images: string[] = [];
    card.find('[class*="PhotoGallery_photoGalleryImage"]').each((_, element) => {
        const src = $(element).attr('src');
        if (src && !images.includes(src)) images.push(src);
    });

    return {
        name,
        profileUrl,
        proId: extractProId(profileUrl),
        rating,
        reviewCount,
        services,
        areaServed,
        badges,
        amenities,
        inBusinessSince,
        responseTime,
        homeownerRecommendation,
        recentQuoteRequests,
        reviewSnippet,
        logoUrl,
        images,
    };
}

export interface ProCardResult extends CardFields {
    position: number;
    /** True when the row is listed under a different nearby city. */
    pageCity: string | null;
}

/**
 * Read one trade + city result page.
 * The page repeats each card in two renderings, so results are de-duplicated
 * by business link and the page's own order is preserved.
 */
export function parseTradePage(html: string, meta: { category: string; categoryLabel?: string; location: string }): ProRecord[] {
    const $ = cheerio.load(html);
    const byUrl = new Map<string, ProRecord>();

    $('a[data-snowplow-component-key="Pro Card"]').each((_, anchor) => {
        const card = $(anchor).closest('article');
        const container = card.length ? card : $(anchor).parent();
        const parsed = cardFromHtml($, container.length ? container : $(anchor).parent());
        if (!parsed) return;
        if (byUrl.has(parsed.profileUrl)) return;

        byUrl.set(parsed.profileUrl, {
            type: 'pro',
            featureType: 'pro_search',
            platform: 'angi',
            name: parsed.name,
            profileUrl: parsed.profileUrl,
            proId: parsed.proId,
            category: meta.category,
            categoryLabel: meta.categoryLabel ?? null,
            services: parsed.services,
            serviceCategories: [],
            rating: parsed.rating,
            reviewCount: parsed.reviewCount,
            reviewBreakdown: [],
            street: null,
            city: null,
            state: null,
            zipCode: null,
            location: parsed.areaServed,
            areaServed: parsed.areaServed,
            phone: null,
            phones: [],
            website: null,
            websiteDomain: null,
            websiteConfidence: null,
            websiteScore: null,
            email: null,
            emails: [],
            socials: {},
            facebookUrl: null,
            instagramUrl: null,
            linkedinUrl: null,
            description: null,
            businessHighlights: [],
            amenities: parsed.amenities,
            badges: parsed.badges,
            acceptedPayments: [],
            faqs: [],
            inBusinessSince: parsed.inBusinessSince,
            yearsInBusiness:
                parsed.inBusinessSince != null ? new Date().getUTCFullYear() - parsed.inBusinessSince : null,
            responseTime: parsed.responseTime,
            responseRate: null,
            homeownerRecommendation: parsed.homeownerRecommendation,
            recentQuoteRequests: parsed.recentQuoteRequests,
            reviewSnippet: parsed.reviewSnippet,
            logoUrl: parsed.logoUrl,
            imageUrl: parsed.images[0] ?? parsed.logoUrl,
            images: parsed.images,
            detailsFetched: false,
            leadDetails: false,
            scrapedAt: new Date().toISOString(),
            searchCategory: meta.category,
            searchLocation: meta.location,
            searchTaskIndex: null,
            searchTaskLabel: null,
            position: byUrl.size + 1,
        });
    });

    // Safety net: if the card markup ever changes shape, still surface the
    // businesses the page declares in its structured data.
    if (!byUrl.size) {
        for (const block of jsonLdBlocks(html)) {
            const lists: Array<Record<string, unknown>> = [];
            const mainEntity = block.mainEntity as Record<string, unknown> | undefined;
            if (mainEntity && Array.isArray(mainEntity.itemListElement)) {
                lists.push(...(mainEntity.itemListElement as Array<Record<string, unknown>>));
            }
            if (Array.isArray(block.itemListElement)) {
                lists.push(...(block.itemListElement as Array<Record<string, unknown>>));
            }
            for (const entry of lists) {
                const item = (entry.item ?? entry) as Record<string, unknown>;
                if (!item || !item.name) continue;
                const url = absoluteUrl(String(item.url || ''));
                if (!url || byUrl.has(url)) continue;
                byUrl.set(url, {
                    type: 'pro',
                    featureType: 'pro_search',
                    platform: 'angi',
                    name: decode(String(item.name)),
                    profileUrl: url,
                    proId: extractProId(url),
                    category: meta.category,
                    categoryLabel: meta.categoryLabel ?? null,
                    services: [],
                    serviceCategories: [],
                    rating: null,
                    reviewCount: null,
                    reviewBreakdown: [],
                    street: null,
                    city: null,
                    state: null,
                    zipCode: null,
                    location: decode(String(item.areaServed || '')) || null,
                    areaServed: decode(String(item.areaServed || '')) || null,
                    phone: null,
                    phones: [],
                    website: null,
                    websiteDomain: null,
                    websiteConfidence: null,
                    websiteScore: null,
                    email: null,
                    emails: [],
                    socials: {},
                    facebookUrl: null,
                    instagramUrl: null,
                    linkedinUrl: null,
                    description: null,
                    businessHighlights: [],
                    amenities: {},
                    badges: [],
                    acceptedPayments: [],
                    faqs: [],
                    inBusinessSince: null,
                    yearsInBusiness: null,
                    responseTime: null,
                    responseRate: null,
                    homeownerRecommendation: null,
                    recentQuoteRequests: null,
                    reviewSnippet: null,
                    logoUrl: null,
                    imageUrl: null,
                    images: [],
                    detailsFetched: false,
                    leadDetails: false,
                    scrapedAt: new Date().toISOString(),
                    searchCategory: meta.category,
                    searchLocation: meta.location,
                    searchTaskIndex: null,
                    searchTaskLabel: null,
                    position: byUrl.size + 1,
                });
            }
        }
    }

    return [...byUrl.values()];
}

/** Business links the page currently returns — used to detect the last page. */
export function countProfileLinks(html: string): number {
    return new Set([...html.matchAll(PROFILE_LINK_RE)].map((match) => match[1])).size;
}

// ---------------------------------------------------------------------------
// Business profile
// ---------------------------------------------------------------------------

export interface ProfileDetails {
    name: string | null;
    rating: number | null;
    reviewCount: number | null;
    reviewBreakdown: ReviewBreakdownEntry[];
    services: string[];
    serviceCategories: string[];
    description: string | null;
    businessHighlights: string[];
    amenities: Record<string, string>;
    badges: string[];
    acceptedPayments: string[];
    faqs: FaqEntry[];
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    location: string | null;
    website: string | null;
    imageUrl: string | null;
    logoUrl: string | null;
    inBusinessSince: number | null;
    yearsInBusiness: number | null;
}

function parseAddress(raw: string): { street: string | null; city: string | null; state: string | null; zipCode: string | null } {
    const text = decode(raw);
    if (!text) return { street: null, city: null, state: null, zipCode: null };
    // "129 Silkstone Street, Hutto, TX 78634"
    const match = text.match(/^(.*?),\s*([^,]+),\s*([A-Za-z]{2})\s*(\d{5}(?:-\d{4})?)?\s*$/);
    if (match) {
        return {
            street: match[1].trim() || null,
            city: match[2].trim() || null,
            state: match[3].toUpperCase(),
            zipCode: match[4] ?? null,
        };
    }
    return { street: text || null, city: null, state: null, zipCode: null };
}

/** Read the full business profile page. */
export function parseProfilePage(html: string, fallbackCategory?: string | null): ProfileDetails {
    const $ = cheerio.load(html);

    const name =
        decode($('h1').first().text()) ||
        decode($('[class*="BusinessProfileHero_businessName"], [data-testid="businessProfileHero"] h2').first().text()) ||
        null;

    let rating =
        numberFrom($('[class*="RatingsLockup_ratingNumber"], [class*="BaseRatingDisplay_ratingNumber"]').first().text()) ??
        numberFrom($('[data-testid="reviewsList"]').first().text().match(/\(([\d,]+)\s*review/i)?.[1]);

    const reviewsSectionText = decode($('[data-testid="reviewBreakdown"]').first().text());
    const ratingFromBreakdown = reviewsSectionText.match(/([\d.]+)\s*\(([\d,]+)\s*reviews?\)/i);
    if (ratingFromBreakdown) {
        rating = numberFrom(ratingFromBreakdown[1]) ?? rating;
    }

    const reviewCount =
        numberFrom(ratingFromBreakdown?.[2]) ??
        numberFrom($('[data-testid="reviewsList"]').first().text().match(/of\s+([\d,]+)\s+reviews/i)?.[1]);

    const reviewBreakdown: ReviewBreakdownEntry[] = [];
    for (const match of html.matchAll(/([1-5])\s*star:\s*([\d.]+)\s*%\s*of reviews/gi)) {
        reviewBreakdown.push({ stars: Number(match[1]), percent: Number(match[2]) });
    }
    reviewBreakdown.sort((a, b) => b.stars - a.stars);

    // Services ("what this pro can help with")
    const services: string[] = [];
    $('[data-testid="businessProfileHero"] [class*="ServiceList"], [data-testid="businessProfileHero"] li').each((_, element) => {
        const value = decode($(element).text());
        if (value && value.length < 120 && !services.includes(value)) services.push(value);
    });
    const heroText = decode($('[data-testid="businessProfileHero"]').first().text());
    for (const match of heroText.matchAll(/,\s*([A-Z][^,]{4,90}?)(?=\s*,\s*[A-Z]|$)/g)) {
        const value = match[1].trim();
        if (value && value.length < 100 && !services.includes(value)) services.push(value);
    }

    const $info = $('[data-testid="business-info"]').first();
    const description =
        decode($info.find('p').first().text()) ||
        decode($('[data-testid="about-us-component"] p').first().text()) ||
        null;

    // Highlights sit under their own "Business highlights" heading, one row each.
    const businessHighlights: string[] = [];
    let yearsInBusiness: number | null = null;
    const $highlightsHeading = $info
        .find('h2')
        .filter((_, element) => /business highlights/i.test(decode($(element).text())))
        .first();
    $highlightsHeading
        .next()
        .children()
        .each((_, element) => {
            const $row = $(element);
            const $labelCell = $row.children('div').last();
            const cell = $labelCell.length ? $labelCell : $row;
            const measure = decode(cell.find('span').last().text());
            const label = decode(cell.clone().children('span').remove().end().text()) || decode($row.text());
            if (!label || label.length > 60) return;
            const value = /^\d{1,3}$/.test(measure) ? `${measure} ${label}` : label;
            if (!businessHighlights.includes(value)) businessHighlights.push(value);
            const experience = value.match(/^(\d{1,3})\s*years? of experience$/i);
            if (experience) yearsInBusiness = Number(experience[1]);
        });

    // Amenities repeat one label + value row each.
    const amenities: Record<string, string> = {};
    $('[data-testid="amenities-component"]')
        .first()
        .find('h3')
        .each((_, element) => {
            const label = decode($(element).text());
            if (!label) return;
            const value = decode($(element).parent().find('p').first().text()) || 'No';
            if (!amenities[label]) amenities[label] = value;
        });

    const sinceYear = decode($info.text()).match(/in business since\s*(\d{4})/i);
    const inBusinessSince = sinceYear
        ? Number(sinceYear[1])
        : yearsInBusiness != null
          ? new Date().getUTCFullYear() - yearsInBusiness
          : null;

    const badges: string[] = [];
    $('[data-testid^="safety-attribute-"], [data-testid="businessProfileHero"] [class*="SafetyAttributes"]')
        .each((_, element) => {
            const value = decode($(element).text());
            if (value && value.length < 40 && !badges.includes(value)) badges.push(value);
        });

    const acceptedPayments: string[] = [];
    $('[data-testid="accepted-payment-component"] [class*="tag"], [data-testid="accepted-payment-component"] li')
        .each((_, element) => {
            const value = decode($(element).text());
            if (value && value.length < 40 && !acceptedPayments.includes(value)) acceptedPayments.push(value);
        });

    const faqs: FaqEntry[] = [];
    for (const block of jsonLdBlocks(html)) {
        if (block['@type'] !== 'FAQPage') continue;
        const questions = Array.isArray(block.mainEntity) ? block.mainEntity : [];
        for (const entry of questions as Array<Record<string, unknown>>) {
            const question = decode(String(entry.name || ''));
            const answer = decode(String((entry.acceptedAnswer as Record<string, unknown> | undefined)?.text || ''));
            if (question && answer) faqs.push({ question, answer });
        }
    }

    const $contact = $('[data-testid="contact-information-component"]').first();
    const addressText = decode($contact.find('h3').first().text()) || decode($contact.find('address').first().text());
    const address = parseAddress(addressText);

    let website: string | null = null;
    $contact.find('a[href^="http"]').each((_, element) => {
        const href = $(element).attr('href') || '';
        if (!website && !/angi\.com/i.test(href)) website = href.split('?')[0];
    });

    const imageUrl = $('[class*="projectImagesCard"] img, [data-testid="projectImagesCard"] img').first().attr('src') || null;
    const logoUrl = $('[class*="BusinessProfileHero_logo"] img, [data-testid="businessProfileHero"] img').first().attr('src') || null;

    return {
        name,
        rating: rating ?? null,
        reviewCount: reviewCount ?? null,
        reviewBreakdown,
        services: services.slice(0, 60),
        serviceCategories: fallbackCategory ? [fallbackCategory] : [],
        description,
        businessHighlights: businessHighlights.slice(0, 30),
        amenities,
        badges,
        acceptedPayments,
        faqs: faqs.slice(0, 40),
        street: address.street,
        city: address.city,
        state: address.state,
        zipCode: address.zipCode,
        location: [address.street, address.city, address.state, address.zipCode].filter(Boolean).join(', ') || null,
        website,
        imageUrl,
        logoUrl,
        inBusinessSince,
        yearsInBusiness,
    };
}

/** Merge profile fields into a card row — enrichment only, never a filter. */
export function mergeProfile(base: ProRecord, details: ProfileDetails): ProRecord {
    const merged: ProRecord = { ...base, detailsFetched: true };
    if (details.name) merged.name = details.name;
    if (details.rating != null) merged.rating = details.rating;
    if (details.reviewCount != null) merged.reviewCount = details.reviewCount;
    if (details.reviewBreakdown.length) merged.reviewBreakdown = details.reviewBreakdown;
    if (details.services.length) merged.services = details.services;
    if (details.serviceCategories.length) merged.serviceCategories = details.serviceCategories;
    if (details.description) merged.description = details.description;
    if (details.businessHighlights.length) merged.businessHighlights = details.businessHighlights;
    if (Object.keys(details.amenities).length) merged.amenities = { ...merged.amenities, ...details.amenities };
    if (details.badges.length) merged.badges = [...new Set([...merged.badges, ...details.badges])];
    if (details.acceptedPayments.length) merged.acceptedPayments = details.acceptedPayments;
    if (details.faqs.length) merged.faqs = details.faqs;
    if (details.street) merged.street = details.street;
    if (details.city) merged.city = details.city;
    if (details.state) merged.state = details.state;
    if (details.zipCode) merged.zipCode = details.zipCode;
    if (details.location) merged.location = details.location;
    if (details.website) merged.website = details.website;
    if (details.imageUrl) merged.imageUrl = details.imageUrl;
    if (details.logoUrl && !merged.logoUrl) merged.logoUrl = details.logoUrl;
    if (details.inBusinessSince != null) {
        merged.inBusinessSince = details.inBusinessSince;
        merged.yearsInBusiness = new Date().getUTCFullYear() - details.inBusinessSince;
    }
    if (details.yearsInBusiness != null) merged.yearsInBusiness = details.yearsInBusiness;
    merged.scrapedAt = new Date().toISOString();
    return merged;
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

export interface ReviewsPage {
    items: ReviewRecord[];
    total: number | null;
    showingFrom: number | null;
    showingTo: number | null;
}

const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_RE = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/;

/**
 * Read one page of a business's review list.
 *
 * The review list is built from layout utilities rather than named classes, so
 * each review is read from the list's own repeating unit and its sections are
 * identified by position and content — never by a hashed class name.
 */
export function parseReviewsPage(
    html: string,
    base: { proId: string | null; proName: string; profileUrl: string; category?: string | null; location?: string | null },
): ReviewsPage {
    const $ = cheerio.load(html);
    const $list = $('[data-testid="reviewsList"]').first();
    const listText = decode($list.text());
    const range = listText.match(/Showing\s+(\d+)\s*-\s*(\d+)\s+of\s+([\d,]+)\s+reviews/i);

    const items: ReviewRecord[] = [];
    const seen = new Set<string>();

    $list.find('article').each((_, element) => {
        const $node = $(element);
        const text = decode($node.text());
        if (!text || text.length < 20) return;

        // The first block of a review holds the reviewer and the date.
        const header = $node.children('div').first();
        const headerSpans = header.find('span');
        const author = decode(headerSpans.first().text()) || null;
        const headerTexts = headerSpans.map((__, span) => decode($(span).text())).get() as string[];
        const dateText = headerTexts.find((value) => MONTH_RE.test(value)) ?? null;

        let date: string | null = null;
        if (dateText) {
            const month = dateText.match(MONTH_RE)?.[1];
            const monthIndex = month ? MONTH_NAMES.indexOf(month) : -1;
            const year = Number(dateText.match(/(\d{4})/)?.[1]);
            if (monthIndex >= 0 && Number.isFinite(year)) {
                date = new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
            }
        }

        const rating = numberFrom(header.find('[aria-label]').first().attr('aria-label'));

        // "Verified Review", the recommendation line, and the project cost are
        // direct children of the review unit.
        let recommend: boolean | null = null;
        let projectCost: string | null = null;
        $node.children('div').each((__, child) => {
            const value = decode($(child).text());
            if (/i recommend this pro/i.test(value)) recommend = !/not? recommend/i.test(value) || /yes, i recommend/i.test(value);
            if (!projectCost) projectCost = value.match(/\$[\d,]+(?:\.\d+)?/)?.[0] ?? null;
        });
        if (recommend === null && /yes, i recommend this pro/i.test(text)) recommend = true;

        // The review body is the first paragraph outside the pro's reply.
        let body: string | null = null;
        let responseFromPro: string | null = null;
        $node.children('div').each((__, child) => {
            const $child = $(child);
            const replyLabel = $child.find('span').filter((___, span) => /^response from /i.test(decode($(span).text()))).first();
            if (replyLabel.length) {
                responseFromPro = decode($child.find('p').first().text()) || null;
                return;
            }
            if (!body) {
                const paragraph = decode($child.children('p').first().text());
                if (paragraph && paragraph.length > 1) body = paragraph;
            }
        });

        const key = `${author ?? ''}|${dateText ?? ''}|${(body ?? text).slice(0, 140)}`;
        if (seen.has(key)) return;
        seen.add(key);

        items.push({
            type: 'review',
            featureType: 'reviews',
            platform: 'angi',
            reviewId: $node.attr('id') || null,
            proId: base.proId,
            proName: base.proName,
            profileUrl: base.profileUrl,
            category: base.category ?? null,
            location: base.location ?? null,
            author,
            rating,
            title: null,
            body,
            date,
            dateText,
            verified: /verified review/i.test(text),
            recommend,
            projectCost,
            responseFromPro,
            scrapedAt: new Date().toISOString(),
        });
    });

    return {
        items,
        total: range ? Number(range[3].replace(/,/g, '')) : null,
        showingFrom: range ? Number(range[1]) : null,
        showingTo: range ? Number(range[2]) : null,
    };
}

// ---------------------------------------------------------------------------
// Lead details merge
// ---------------------------------------------------------------------------

export interface LeadDetailsResult {
    website?: string | null;
    websiteDomain?: string | null;
    websiteConfidence?: 'high' | 'medium' | 'low';
    websiteScore?: number;
    emails: string[];
    phones: string[];
    socialMedia: Record<string, string | null>;
}

/** Merge verified website + contacts into a row — adds, never drops. */
export function mergeLeadDetails(record: ProRecord, details: LeadDetailsResult): ProRecord {
    const merged: ProRecord = { ...record, leadDetails: true };
    if (details.website) merged.website = details.website;
    if (details.websiteDomain) merged.websiteDomain = details.websiteDomain;
    if (details.websiteConfidence) merged.websiteConfidence = details.websiteConfidence;
    if (details.websiteScore != null) merged.websiteScore = details.websiteScore;
    if (details.emails.length) {
        merged.emails = details.emails;
        merged.email = details.emails[0];
    }
    if (details.phones.length) {
        merged.phones = details.phones;
        if (!merged.phone) merged.phone = details.phones[0];
    }
    const socials = Object.fromEntries(
        Object.entries(details.socialMedia || {}).filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    if (Object.keys(socials).length) merged.socials = { ...merged.socials, ...socials };
    if (socials.facebook) merged.facebookUrl = socials.facebook;
    if (socials.instagram) merged.instagramUrl = socials.instagram;
    if (socials.linkedin) merged.linkedinUrl = socials.linkedin;
    merged.scrapedAt = new Date().toISOString();
    return merged;
}
