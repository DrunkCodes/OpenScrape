/**
 * Listing normalization.
 *
 * Turns the structured payload of a market document (or a single listing
 * document) into flat, typed listing records. Every field is read defensively:
 * a missing shape yields null / empty rather than an exception.
 */

import type { ListingRecord } from '../types.js';
import { decodeListingId, findByType, getPath, readDocumentTitle, readPagePayload, walkPayload } from './payload.js';

export interface ListingContext {
    market: string;
    checkIn: string | null;
    checkOut: string | null;
}

const CURRENCY_BY_SYMBOL: Array<[string, string]> = [
    ['A$', 'AUD'],
    ['C$', 'CAD'],
    ['R$', 'BRL'],
    ['$', 'USD'],
    ['€', 'EUR'],
    ['£', 'GBP'],
    ['¥', 'JPY'],
    ['₹', 'INR'],
    ['₩', 'KRW'],
];

function toNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = typeof value === 'string' ? Number.parseFloat(value.replace(/,/g, '')) : Number(value);
    return Number.isFinite(num) ? num : null;
}

function asString(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
}

function currencyFrom(display: string | null): string | null {
    if (!display) return null;
    for (const [symbol, code] of CURRENCY_BY_SYMBOL) {
        if (display.includes(symbol)) return code;
    }
    return null;
}

function moneyFrom(text: string | null): number | null {
    if (!text) return null;
    const match = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
    return match ? toNumber(match[1]) : null;
}

/** "Home in Austin" → { propertyType: "Home", area: "Austin" } */
function splitCardTitle(title: string | null): { propertyType: string | null; area: string | null } {
    const value = title ?? '';
    const match = value.match(/^(.+?)\s+in\s+(.+)$/i);
    if (match) return { propertyType: match[1].trim(), area: match[2].trim() };
    return { propertyType: null, area: null };
}

/** Reads bed / bedroom / bath counts from the card's amenity lines. */
function readAmenityCounts(structuredContent: unknown): {
    beds: number | null;
    bedrooms: number | null;
    baths: number | null;
} {
    let beds: number | null = null;
    let bedrooms: number | null = null;
    let baths: number | null = null;

    const lines = getPath(structuredContent, ['mapPrimaryLine']);
    if (!Array.isArray(lines)) return { beds, bedrooms, baths };

    for (const line of lines) {
        const body = asString(getPath(line, ['body'])) ?? '';
        if (!body) continue;

        if (/bath/i.test(body)) {
            const match = body.match(/(\d+(?:\.\d+)?)\s*(?:shared\s*)?bath/i);
            if (match && baths === null) baths = toNumber(match[1]);
            continue;
        }
        if (/bedroom/i.test(body)) {
            const match = body.match(/(\d+(?:\.\d+)?)\s*bedroom/i);
            if (match && bedrooms === null) bedrooms = toNumber(match[1]);
            continue;
        }
        if (/bed/i.test(body)) {
            const match = body.match(/(\d+(?:\.\d+)?)\s*[\w-]*\s*beds?\b/i);
            if (match && beds === null) beds = toNumber(match[1]);
        }
    }

    return { beds, bedrooms, baths };
}

function readImages(card: Record<string, unknown>): string[] {
    const pictures = card.contextualPictures;
    if (!Array.isArray(pictures)) return [];
    const urls: string[] = [];
    for (const picture of pictures.slice(0, 12)) {
        const url = asString(getPath(picture, ['picture']));
        if (url) urls.push(url);
    }
    return urls;
}

function readIsGuestFavorite(card: Record<string, unknown>): boolean | null {
    const badges = card.badges;
    if (!Array.isArray(badges)) return null;
    const hasGuestFavorite = badges.some(
        (badge) => getPath(badge, ['loggingContext', 'badgeType']) === 'GUEST_FAVORITE',
    );
    return hasGuestFavorite;
}

function readPrice(card: Record<string, unknown>): {
    price: number | null;
    pricePerNight: number | null;
    priceDisplay: string | null;
    currency: string | null;
} {
    const displayLine = getPath(card, ['structuredDisplayPrice', 'primaryLine']);
    const priceDisplay = asString(getPath(displayLine, ['price']));
    const qualifier = asString(getPath(displayLine, ['qualifier']));

    const price = moneyFrom(priceDisplay);
    let pricePerNight: number | null = null;
    let currency = currencyFrom(priceDisplay);

    const priceDetails = getPath(card, ['structuredDisplayPrice', 'explanationData', 'priceDetails']);
    if (Array.isArray(priceDetails)) {
        for (const group of priceDetails) {
            const items = getPath(group, ['items']);
            if (!Array.isArray(items)) continue;

            for (const item of items) {
                const description = asString(getPath(item, ['description']));
                // e.g. "2 nights x $175.00" → 175.00 per night
                const nightly = description?.match(/x\s*([^\d\s]*)\s*([\d.,]+)/i);
                if (nightly) {
                    pricePerNight = toNumber(nightly[2]);
                    currency = currency ?? currencyFrom(nightly[1]);
                    break;
                }
            }
            if (pricePerNight !== null) break;
        }
    }

    // Fall back to dividing the stay total by the number of nights when known.
    if (pricePerNight === null && price !== null && qualifier) {
        const nights = qualifier.match(/(\d+)\s*night/i);
        const count = nights ? toNumber(nights[1]) : null;
        if (count && count > 0) pricePerNight = Math.round((price / count) * 100) / 100;
    }

    return {
        price: price ?? pricePerNight,
        pricePerNight,
        priceDisplay,
        currency: currency ?? 'USD',
    };
}

function readRating(card: Record<string, unknown>): { rating: number | null; reviewCount: number | null } {
    const localized = asString(card.avgRatingLocalized) ?? asString(card.avgRatingA11yLabel);
    if (!localized) return { rating: null, reviewCount: null };

    const ratingMatch = localized.match(/(\d+[.,]\d+)/);
    const reviewMatch = localized.match(/(\d[\d,]*)\s*reviews?/i) ?? localized.match(/\(([\d,]+)\)/);
    return {
        rating: ratingMatch ? toNumber(ratingMatch[1].replace(',', '.')) : null,
        reviewCount: reviewMatch ? toNumber(reviewMatch[1].replace(/,/g, '')) : null,
    };
}

/** Normalize one listing card from a market document. */
function normalizeCard(card: Record<string, unknown>, ctx: ListingContext): ListingRecord | null {
    const descriptor = card.demandStayListing as
        | { id?: unknown; location?: { coordinate?: { latitude?: unknown; longitude?: unknown } } }
        | null
        | undefined;

    const listingId = decodeListingId(asString(descriptor?.id));
    if (!listingId) return null;

    const title =
        asString(getPath(card, ['nameLocalized', 'localizedStringWithTranslationPreference'])) ??
        asString(card.subtitle) ??
        asString(card.title);

    const { propertyType, area } = splitCardTitle(asString(card.title));
    const amenities = readAmenityCounts(card.structuredContent);
    const price = readPrice(card);
    const rating = readRating(card);
    const coordinate = descriptor?.location?.coordinate;
    const city = ctx.market || area;

    return {
        type: 'listing',
        listingId,
        title: title ?? `Listing ${listingId}`,
        url: `https://www.airbnb.com/rooms/${listingId}`,
        city: city || null,
        neighborhood: null,
        location: city || null,
        latitude: toNumber(coordinate?.latitude),
        longitude: toNumber(coordinate?.longitude),
        // Room type ("Entire home/apt") is only exposed on a listing document.
        roomType: null,
        propertyType,
        beds: amenities.beds,
        bedrooms: amenities.bedrooms,
        baths: amenities.baths,
        personCapacity: null,
        price: price.price,
        pricePerNight: price.pricePerNight,
        priceDisplay: price.priceDisplay,
        currency: price.currency,
        rating: rating.rating,
        reviewCount: rating.reviewCount,
        isGuestFavorite: readIsGuestFavorite(card),
        images: readImages(card),
        description: null,
        hostId: null,
        hostName: null,
        hostUrl: null,
        isSuperhost: null,
        searchLocation: ctx.market || null,
        checkIn: ctx.checkIn,
        checkOut: ctx.checkOut,
        scrapedAt: new Date().toISOString(),
    };
}

function stripHtml(value: string): string {
    return value
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export interface MarketPage {
    listings: ListingRecord[];
    /** Advances to the next result set when the market has more to offer. */
    cursors: string[];
}

/** Normalize one market document, including any continuation cursors it exposes. */
export function readMarketPage(body: string, ctx: ListingContext): MarketPage {
    const payload = readPagePayload(body);
    if (!payload) return { listings: [], cursors: [] };

    const listings: ListingRecord[] = [];
    const seen = new Set<string>();
    let cursors: string[] = [];

    walkPayload(payload, (node) => {
        if (!cursors.length && node.__typename === 'StaysSearchPaginationInfo') {
            const found = node.pageCursors;
            if (Array.isArray(found)) {
                cursors = found.filter((value): value is string => typeof value === 'string' && value.length > 0);
            }
        }

        const resultSets = [
            getPath(node, ['data', 'presentation', 'staysSearch', 'results', 'searchResults']),
            getPath(node, [
                'data',
                'presentation',
                'explore',
                'sections',
                'sectionIndependentData',
                'staysSearch',
                'results',
                'searchResults',
            ]),
        ];

        for (const set of resultSets) {
            if (!Array.isArray(set)) continue;
            for (const item of set) {
                if (!item || typeof item !== 'object') continue;
                const record = normalizeCard(item as Record<string, unknown>, ctx);
                if (record && !seen.has(record.listingId)) {
                    seen.add(record.listingId);
                    listings.push(record);
                }
            }
        }
    });

    return { listings, cursors };
}

/**
 * Read the extra details a single listing document exposes: owner attribution,
 * capacity, coordinates, rating signals and a description excerpt.
 */
export function normalizeListingDocument(
    body: string,
    listingId: string,
    ctx: ListingContext,
): Partial<ListingRecord> | null {
    const out: Partial<ListingRecord> = {
        type: 'listing',
        listingId,
        url: `https://www.airbnb.com/rooms/${listingId}`,
        searchLocation: ctx.market || null,
        checkIn: ctx.checkIn,
        checkOut: ctx.checkOut,
        scrapedAt: new Date().toISOString(),
    };

    const payload = readPagePayload(body);
    if (!payload) {
        const title = readDocumentTitle(body);
        return title ? { ...out, title } : null;
    }

    const sharingConfig = findByType(payload, 'PdpSharingConfig');
    const eventData = findByType(payload, 'PdpEventData');
    const seo = findByType(payload, 'SeoFeatures');
    const passport = findByType(payload, 'PassportCardData');
    const location = findByType(payload, 'StaysPdpLocation');
    const descriptions = findByType(payload, 'DemandStayListingPdpPresentationDescriptions');

    // Only build a row when the document really carries an available listing.
    const hasListingSignal =
        Boolean(eventData) ||
        asString(getPath(seo, ['ogTags', 'ogType'])) === 'airbedandbreakfast:listing' ||
        Boolean(asString(getPath(sharingConfig, ['propertyType'])));
    if (!hasListingSignal) return null;

    const seoTitle = asString(getPath(seo, ['title']));
    out.title =
        asString(getPath(seo, ['ogTags', 'ogDescription'])) ??
        (seoTitle ? seoTitle.split(' - ')[0].trim() : null) ??
        readDocumentTitle(body) ??
        `Listing ${listingId}`;

    out.propertyType = asString(getPath(sharingConfig, ['propertyType']));
    out.roomType = asString(getPath(eventData, ['roomType']));
    out.personCapacity =
        toNumber(getPath(eventData, ['personCapacity'])) ?? toNumber(getPath(sharingConfig, ['personCapacity']));
    out.latitude = toNumber(getPath(eventData, ['listingLat'])) ?? toNumber(getPath(location, ['latitude']));
    out.longitude = toNumber(getPath(eventData, ['listingLng'])) ?? toNumber(getPath(location, ['longitude']));
    out.rating =
        toNumber(getPath(eventData, ['guestSatisfactionOverall'])) ??
        toNumber(getPath(sharingConfig, ['starRating']));
    out.reviewCount =
        toNumber(getPath(eventData, ['visibleReviewCount'])) ?? toNumber(getPath(sharingConfig, ['reviewCount']));
    out.location = asString(getPath(location, ['subtitle'])) ?? out.location ?? null;
    out.city = asString(getPath(location, ['localizedLocation'])) ?? out.city ?? null;
    if (!out.city && out.location) out.city = out.location.split(',')[0].trim() || null;

    const imageUrl = asString(getPath(sharingConfig, ['imageUrl']));
    if (imageUrl) out.images = [imageUrl];

    const rawDescription = asString(getPath(descriptions, ['longDescriptionHtml', 'localizedStringWithTranslationPreference']));
    if (rawDescription) {
        const cleaned = stripHtml(rawDescription);
        if (cleaned.length > 40) out.description = cleaned.slice(0, 1500);
    }

    if (passport) {
        const hostId = decodeListingId(asString(passport.userId)) ?? decodeListingId(asString(passport.contextualUserId));
        if (hostId) {
            out.hostId = hostId;
            out.hostName = asString(passport.name);
            out.hostUrl = `https://www.airbnb.com/users/show/${hostId}`;
        }
        if (typeof passport.isSuperhost === 'boolean') out.isSuperhost = passport.isSuperhost;
    }

    if (typeof eventData?.isSuperhost === 'boolean') out.isSuperhost = eventData.isSuperhost;

    return out;
}
