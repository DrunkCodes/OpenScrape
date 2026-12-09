import { getNth, stripJsonPrefix, toStringArray } from '../utils/array.js';
import { extractKgIdFromBusiness } from '../utils/placePage.js';
import { buildPlaceUrl, encodePlusCode } from '../utils/url.js';
import type { AddressParts, FeatureType, PlaceRecord } from '../types.js';
import { parseLinkSources } from './links.js';
import { parseOpenHours } from './hours.js';

function parseAddressParts(business: unknown[]): AddressParts | null {
    const parts = getNth<unknown[]>(business, 2);
    if (!Array.isArray(parts) || !parts.length) return null;

    const street = parts[0] != null ? String(parts[0]) : null;
    const cityLine = parts[1] != null ? String(parts[1]) : null;
    let city: string | null = null;
    let state: string | null = null;
    let postalCode: string | null = null;

    if (cityLine) {
        const match = cityLine.match(/^(.+?),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)?$/);
        if (match) {
            city = match[1] ?? null;
            state = match[2] ?? null;
            postalCode = match[3] ?? null;
        } else {
            city = cityLine;
        }
    }

    return {
        street,
        city,
        state,
        postalCode,
        country: getNth<string>(business, 243) ?? null,
        borough: getNth<string>(business, 14) ?? null,
    };
}

function parseReviewsPerRating(business: unknown[]): Record<string, number> | null {
    const values = getNth<unknown[]>(business, 175, 3);
    if (!Array.isArray(values) || values.length < 5) return null;
    return {
        '1': Math.round(getNth<number>(values, 0) ?? 0),
        '2': Math.round(getNth<number>(values, 1) ?? 0),
        '3': Math.round(getNth<number>(values, 2) ?? 0),
        '4': Math.round(getNth<number>(values, 3) ?? 0),
        '5': Math.round(getNth<number>(values, 4) ?? 0),
    };
}

function parseImageUrls(business: unknown[]): string[] {
    const rows = getNth<unknown[]>(business, 171, 0) ?? [];
    const images: string[] = [];
    for (const row of rows) {
        const url = getNth<string>(row, 3, 0, 6, 0) ?? getNth<string>(row, 6, 0);
        if (url && !images.includes(url)) images.push(url);
    }
    return images;
}

function parseThumbnail(business: unknown[]): string | null {
    return (
        getNth<string>(business, 72, 0, 1, 6, 0) ??
        getNth<string>(business, 37, 0, 0, 6, 0) ??
        getNth<string>(business, 51, 0) ??
        null
    );
}

function parseOwner(business: unknown[]): PlaceRecord['owner'] {
    const id = getNth<string>(business, 57, 2) ?? null;
    const name = getNth<string>(business, 57, 1) ?? null;
    return {
        id,
        name,
        link: id ? `https://www.google.com/maps/contrib/${id}` : null,
    };
}

function normalizePhone(value: string | undefined): string | null {
    if (!value) return null;
    return value.replace(/\s+/g, ' ').trim() || null;
}

export function businessArrayToPlace(
    business: unknown[],
    options: {
        featureType: FeatureType;
        searchQuery?: string | null;
        searchLocation?: string | null;
        searchTaskIndex?: number | null;
        searchTaskLabel?: string | null;
        position?: number | null;
        sourceUrl?: string | null;
        includeRaw?: boolean;
        includeImages?: boolean;
    },
): PlaceRecord {
    const title = getNth<string>(business, 11) ?? null;
    const categories = toStringArray(getNth(business, 13));
    const latitude = getNth<number>(business, 9, 2) ?? null;
    const longitude = getNth<number>(business, 9, 3) ?? null;
    const dataId = getNth<string>(business, 10) ?? null;
    const placeId = getNth<string>(business, 78) ?? null;
    const links = parseLinkSources(business);

    const address =
        getNth<string>(business, 18) ??
        getNth<string>(business, 39) ??
        (Array.isArray(getNth(business, 2)) ? toStringArray(getNth(business, 2)).join(', ') : null);

    return {
        featureType: options.featureType,
        title,
        placeId,
        dataId,
        cid: getNth<string>(business, 10, 5, 0) ?? null,
        category: categories[0] ?? null,
        categories,
        address,
        completeAddress: parseAddressParts(business),
        neighborhood: getNth<string>(business, 14) ?? null,
        latitude,
        longitude,
        plusCode: latitude != null && longitude != null ? encodePlusCode(latitude, longitude) : null,
        phone: normalizePhone(getNth<string>(business, 178, 0, 0) ?? getNth<string>(business, 3, 0)),
        website: getNth<string>(business, 7, 0) ?? null,
        rating: getNth<number>(business, 4, 7) ?? null,
        reviewCount:
            Math.round(
                getNth<number>(business, 4, 8) ??
                    getNth<number>(business, 5, 2) ??
                    getNth<number>(business, 35, 1, 0) ??
                    0,
            ) || null,
        reviewsPerRating: parseReviewsPerRating(business),
        priceRange: getNth<string>(business, 4, 2) ?? null,
        status: getNth<string>(business, 34, 4, 4) ?? null,
        description: getNth<string>(business, 32, 1, 1) ?? null,
        timezone: getNth<string>(business, 30) ?? null,
        openHours: Object.keys(parseOpenHours(business)).length ? parseOpenHours(business) : null,
        popularTimes: null,
        thumbnail: parseThumbnail(business),
        images: options.includeImages ? parseImageUrls(business) : [],
        reservations: links.reservations,
        orderOnline: links.orderOnline,
        menu: links.menu,
        owner: parseOwner(business),
        placeUrl: buildPlaceUrl({ title, placeId, dataId, latitude, longitude }),
        kgId: extractKgIdFromBusiness(business),
        emails: [],
        reviewsUrl: getNth<string>(business, 4, 3, 0) ?? null,
        searchQuery: options.searchQuery ?? null,
        searchLocation: options.searchLocation ?? null,
        searchTaskIndex: options.searchTaskIndex ?? null,
        searchTaskLabel: options.searchTaskLabel ?? null,
        position: options.position ?? null,
        sourceUrl: options.sourceUrl ?? null,
        scrapedAt: new Date().toISOString(),
        raw: options.includeRaw ? { business } : undefined,
    };
}

export function getBusinessArrayFromPreview(raw: string): unknown[] {
    const data = JSON.parse(stripJsonPrefix(raw));
    const business = getNth<unknown[]>(data, 6);
    if (!Array.isArray(business)) throw new Error('Invalid place preview payload');
    return business;
}

export function parseSearchResults(
    raw: string,
    options: {
        searchQuery?: string | null;
        searchLocation?: string | null;
        searchTaskIndex?: number | null;
        searchTaskLabel?: string | null;
        featureType?: FeatureType;
        includeRaw?: boolean;
        startPosition?: number;
    } = {},
): PlaceRecord[] {
    const data = JSON.parse(stripJsonPrefix(raw));
    const container = Array.isArray(data) ? data[0] : null;
    if (!Array.isArray(container)) return [];

    const items = getNth<unknown[]>(container, 1);
    if (!Array.isArray(items) || items.length < 2) return [];

    const places: PlaceRecord[] = [];
    for (let i = 1; i < items.length; i += 1) {
        const row = items[i];
        if (!Array.isArray(row)) continue;
        const business = getNth<unknown[]>(row, 14);
        if (!Array.isArray(business) || !getNth<string>(business, 11)) continue;

        places.push(
            businessArrayToPlace(business, {
                featureType: options.featureType ?? 'search',
                searchQuery: options.searchQuery ?? null,
                searchLocation: options.searchLocation ?? null,
                searchTaskIndex: options.searchTaskIndex ?? null,
                searchTaskLabel: options.searchTaskLabel ?? null,
                position: (options.startPosition ?? 0) + places.length + 1,
                includeRaw: options.includeRaw,
            }),
        );
    }

    return places;
}

export function parsePlacePreview(
    raw: string,
    options: {
        featureType?: FeatureType;
        sourceUrl?: string | null;
        includeRaw?: boolean;
        includeImages?: boolean;
        seed?: Partial<PlaceRecord>;
    } = {},
): PlaceRecord {
    const data = JSON.parse(stripJsonPrefix(raw));
    const business = getNth<unknown[]>(data, 6);
    if (!Array.isArray(business)) {
        throw new Error('Invalid place preview payload');
    }

    const parsed = businessArrayToPlace(business, {
        featureType: options.featureType ?? 'place',
        sourceUrl: options.sourceUrl ?? null,
        includeRaw: options.includeRaw,
        includeImages: options.includeImages,
    });

    return {
        ...parsed,
        ...options.seed,
        title: parsed.title ?? options.seed?.title ?? null,
        placeId: parsed.placeId ?? options.seed?.placeId ?? null,
        dataId: parsed.dataId ?? options.seed?.dataId ?? null,
        latitude: parsed.latitude ?? options.seed?.latitude ?? null,
        longitude: parsed.longitude ?? options.seed?.longitude ?? null,
        address: parsed.address ?? options.seed?.address ?? null,
        categories: parsed.categories.length ? parsed.categories : (options.seed?.categories ?? []),
        category: parsed.category ?? options.seed?.category ?? null,
        featureType: options.featureType ?? 'place',
        sourceUrl: options.sourceUrl ?? options.seed?.sourceUrl ?? null,
    };
}