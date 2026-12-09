import * as cheerio from 'cheerio';
import { PRICE_BAND_SYMBOLS } from '../config/constants.js';
import { emptyRestaurant, type FeatureType, type RestaurantRecord } from '../types.js';

export interface RawRestaurant {
    restaurantId?: number;
    name?: string;
    type?: string;
    urls?: { profileLink?: { link?: string } };
    priceBand?: { priceBandId?: number; name?: string; currencySymbol?: string };
    neighborhood?: { name?: string };
    statistics?: {
        recentReservationCount?: number;
        reviews?: {
            allTimeTextReviewCount?: number;
            ratings?: { overall?: { rating?: number } };
        };
    };
    primaryCuisine?: { name?: string };
    cuisines?: Array<{ name?: string }>;
    features?: {
        bar?: boolean;
        counter?: boolean;
        highTop?: boolean;
        outdoor?: boolean;
        reservationMaxPartySize?: number;
    };
    privateDining?: { hasPrivateDining?: boolean; hasEnhancedPrivateDining?: boolean };
    photos?: {
        gallery?: { photos?: Array<{ thumbnails?: Array<{ url?: string }>; pid?: number }> };
        profileV3?: { medium?: { url?: string } };
    };
    awards?: string[] | null;
    diningStyle?: string;
    coordinates?: { latitude?: number; longitude?: number };
    address?: { line1?: string; line2?: string; city?: string; state?: string; postCode?: string; country?: string };
    description?: string;
    website?: string;
    topReview?: { highlightedText?: string };
    mostRecentReview?: { highlightedText?: string; text?: string };
    hasTakeout?: boolean;
    contactInformation?: { phoneNumber?: string; formattedPhoneNumber?: string };
    offers?: Array<{ name?: string }>;
    deliveryPartners?: Array<{ name?: string }>;
    orderOnlineLink?: string | null;
    [key: string]: unknown;
}

function normalizeUrl(url: string): string {
    if (url.startsWith('//')) return `https:${url}`;
    return url;
}

function stripHtml(html: string | null | undefined): string | null {
    if (!html) return null;
    return (
        html
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, '')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#x27;/g, "'")
            .trim() || null
    );
}

export function parseRestaurant(raw: RawRestaurant, featureType: FeatureType): RestaurantRecord {
    const r = emptyRestaurant(featureType);

    r.restaurantId = raw.restaurantId ?? null;
    r.name = raw.name ?? null;
    r.type = raw.type ?? null;
    r.diningStyle = raw.diningStyle ?? null;
    r.description = stripHtml(raw.description) ?? null;
    r.url = raw.urls?.profileLink?.link ?? null;

    r.addressLine1 = raw.address?.line1 ?? null;
    r.addressLine2 = raw.address?.line2 ?? null;
    r.city = raw.address?.city ?? null;
    r.state = raw.address?.state ?? null;
    r.postCode = raw.address?.postCode ?? null;
    r.country = raw.address?.country ?? null;
    r.neighborhood = raw.neighborhood?.name ?? null;
    r.latitude = raw.coordinates?.latitude ?? null;
    r.longitude = raw.coordinates?.longitude ?? null;

    r.priceBandId = raw.priceBand?.priceBandId ?? null;
    r.priceBandName = raw.priceBand?.name ?? null;
    r.priceRange = r.priceBandId ? (PRICE_BAND_SYMBOLS[r.priceBandId] ?? null) : null;
    r.currencySymbol = raw.priceBand?.currencySymbol ?? null;

    r.rating = raw.statistics?.reviews?.ratings?.overall?.rating ?? null;
    r.reviewCount = raw.statistics?.reviews?.allTimeTextReviewCount ?? null;
    r.reservationCount = raw.statistics?.recentReservationCount ?? null;

    r.primaryCuisine = raw.primaryCuisine?.name ?? null;
    if (Array.isArray(raw.cuisines)) {
        r.cuisine = raw.cuisines.map((c) => c?.name ?? '').filter(Boolean);
    }
    if (!r.cuisine.length && r.primaryCuisine) r.cuisine = [r.primaryCuisine];

    r.hasBar = raw.features?.bar ?? null;
    r.hasCounter = raw.features?.counter ?? null;
    r.hasHighTop = raw.features?.highTop ?? null;
    r.hasOutdoor = raw.features?.outdoor ?? null;
    r.maxPartySize = raw.features?.reservationMaxPartySize ?? null;
    r.hasPrivateDining = raw.privateDining?.hasPrivateDining ?? null;
    r.hasEnhancedPrivateDining = raw.privateDining?.hasEnhancedPrivateDining ?? null;
    r.hasTakeout = raw.hasTakeout ?? null;

    r.photoUrl = raw.photos?.profileV3?.medium?.url
        ? normalizeUrl(raw.photos.profileV3.medium.url)
        : null;
    r.imageUrls =
        raw.photos?.gallery?.photos
            ?.map((photo) => photo.thumbnails?.[0]?.url)
            .filter((u): u is string => Boolean(u))
            .map(normalizeUrl) ?? [];

    if (raw.awards && Array.isArray(raw.awards) && raw.awards.length > 0) {
        r.awards = raw.awards as string[];
    }

    r.phoneNumber = raw.contactInformation?.phoneNumber ?? null;
    r.formattedPhoneNumber = raw.contactInformation?.formattedPhoneNumber ?? null;
    r.topReviewText =
        raw.topReview?.highlightedText ?? raw.mostRecentReview?.highlightedText ?? raw.mostRecentReview?.text ?? null;

    if (raw.website) {
        const site = normalizeUrl(raw.website);
        if (/^https?:\/\//i.test(site)) {
            r.website = site;
            r.websites = [site];
        }
    }

    if (raw.offers && Array.isArray(raw.offers) && raw.offers.length > 0) {
        r.offers = raw.offers.map((offer) => offer.name ?? '').filter(Boolean);
    }
    if (raw.deliveryPartners && Array.isArray(raw.deliveryPartners) && raw.deliveryPartners.length > 0) {
        r.deliveryPartners = raw.deliveryPartners.map((partner) => partner.name ?? '').filter(Boolean);
    }
    r.orderOnlineUrl = raw.orderOnlineLink ?? null;

    return r;
}

export function parseRestaurants(rawRestaurants: unknown[], featureType: FeatureType): RestaurantRecord[] {
    return rawRestaurants
        .filter((r): r is RawRestaurant => typeof r === 'object' && r !== null && 'restaurantId' in r)
        .map((r) => parseRestaurant(r, featureType));
}

export function extractInitialState(windowVars: Record<string, unknown>): Record<string, unknown> | null {
    const state = windowVars.__INITIAL_STATE__;
    if (typeof state === 'object' && state !== null) {
        return state as Record<string, unknown>;
    }
    return null;
}

export interface MultiSearchResult {
    restaurants: unknown[];
    totalRestaurantCount: number;
    pageNumber: number;
    limit: number;
}

export function extractMultiSearch(initialState: Record<string, unknown>): MultiSearchResult | null {
    const ms = initialState.multiSearch;
    if (typeof ms === 'object' && ms !== null) {
        const m = ms as Record<string, unknown>;
        const restaurants = (m.restaurants as unknown[]) ?? [];
        if (restaurants.length > 0 || m.totalRestaurantCount != null) {
            return {
                restaurants,
                totalRestaurantCount: (m.totalRestaurantCount as number) ?? restaurants.length,
                pageNumber: (m.pageNumber as number) ?? 1,
                limit: (m.limit as number) ?? 50,
            };
        }
    }

    const found = findRestaurantArray(initialState, 0);
    if (found && found.length > 0) {
        return {
            restaurants: found,
            totalRestaurantCount: found.length,
            pageNumber: 1,
            limit: found.length,
        };
    }

    return null;
}

function findRestaurantArray(obj: unknown, depth: number): unknown[] | null {
    if (!obj || depth > 10) return null;
    if (Array.isArray(obj)) {
        if (
            obj.length > 0 &&
            typeof obj[0] === 'object' &&
            obj[0] !== null &&
            'restaurantId' in (obj[0] as object)
        ) {
            return obj;
        }
        for (const item of obj) {
            const hit = findRestaurantArray(item, depth + 1);
            if (hit) return hit;
        }
        return null;
    }
    if (typeof obj === 'object') {
        for (const value of Object.values(obj as Record<string, unknown>)) {
            const hit = findRestaurantArray(value, depth + 1);
            if (hit) return hit;
        }
    }
    return null;
}

export interface SearchParamInput {
    term?: string;
    metroId?: number | null;
    latitude?: number;
    longitude?: number;
    dateTime?: string;
    partySize?: number;
    priceBandIds?: number[];
    pageNumber?: number;
}

export function buildSearchParams(input: SearchParamInput): Record<string, string | number> {
    const params: Record<string, string | number> = {};

    if (input.term) params.term = input.term;
    if (input.metroId) params.metroId = input.metroId;
    if (input.latitude) params.latitude = input.latitude;
    if (input.longitude) params.longitude = input.longitude;
    if (input.dateTime) params.dateTime = input.dateTime;
    if (input.partySize) params.covers = input.partySize;
    if (input.pageNumber && input.pageNumber > 1) params.page = input.pageNumber;
    if (input.priceBandIds?.length) params.priceBandIds = input.priceBandIds.join(',');

    return params;
}

/**
 * Fallback parser for detail pages when structured state is unavailable.
 * Reads Open Graph / meta tags and JSON-LD.
 */
export function parseRestaurantFromHtml($: cheerio.CheerioAPI, path: string): RestaurantRecord | null {
    const title = $('meta[property="og:title"]').attr('content') ?? $('title').text();
    const description =
        $('meta[property="og:description"]').attr('content') ?? $('meta[name="description"]').attr('content');
    const image = $('meta[property="og:image"]').attr('content');
    const canonical = $('link[rel="canonical"]').attr('href');

    const record = emptyRestaurant('restaurant_details');
    record.name = title ? title.replace(/ \| OpenTable$/, '').trim() : null;
    record.description = description || null;
    record.photoUrl = image || null;
    record.url = canonical || null;

    const idMatch = path.match(/-(\d+)$/);
    if (idMatch) record.restaurantId = Number.parseInt(idMatch[1], 10);

    $('script[type="application/ld+json"]').each((_, element) => {
        try {
            const data = JSON.parse($(element).text());
            if (data['@type'] === 'Restaurant' || data['@type'] === 'FoodEstablishment') {
                record.name = data.name ?? record.name;
                record.description = data.description ?? record.description;
                record.phoneNumber = data.telephone ?? null;
                if (data.address) {
                    record.addressLine1 = data.address.streetAddress ?? null;
                    record.city = data.address.addressLocality ?? null;
                    record.state = data.address.addressRegion ?? null;
                    record.postCode = data.address.postalCode ?? null;
                    record.country = data.address.addressCountry ?? null;
                }
                if (data.geo) {
                    record.latitude = data.geo.latitude ?? null;
                    record.longitude = data.geo.longitude ?? null;
                }
                if (data.aggregateRating) {
                    const rating = Number.parseFloat(data.aggregateRating.ratingValue);
                    if (Number.isFinite(rating)) record.rating = rating;
                    const count = Number.parseInt(data.aggregateRating.reviewCount, 10);
                    if (Number.isFinite(count)) record.reviewCount = count;
                }
                if (data.servesCuisine) {
                    const cuisines = Array.isArray(data.servesCuisine) ? data.servesCuisine : [data.servesCuisine];
                    record.cuisine = cuisines.filter(Boolean);
                    record.primaryCuisine = record.cuisine[0] ?? null;
                }
                if (data.priceRange) record.priceRange = String(data.priceRange);
            }
        } catch {
            /* ignore malformed JSON-LD */
        }
    });

    if (!record.name && !record.restaurantId) return null;
    return record;
}
