/**
 * Normalize collected structured data into flat, consistent records.
 *
 * Every recognizable property or destination item is normalized into a single
 * record shape. Deduping happens by id, preferring the richest value for each
 * field.
 */
import { BASE_URL, COUNTRY_NAME_TO_CODE, STORE_DATA_MARKER } from '../config/constants.js';
import type { DestinationRecord, PropertyRecord, ReviewHighlight } from '../types.js';

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
}

function asString(value: unknown): string | null {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed || null;
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return null;
}

function asNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const parsed = Number.parseFloat(value.replace(/[^0-9.-]/g, ''));
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function asBoolean(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null;
}

function absoluteUrl(value: unknown): string | null {
    const raw = asString(value);
    if (!raw) return null;
    if (raw.startsWith('http')) return raw;
    if (raw.startsWith('/')) return `${BASE_URL}${raw}`;
    return null;
}

/** Pull the embedded JSON store out of a destination page. */
export function extractStoreData(html: string): Raw | null {
    const markerIndex = html.indexOf(STORE_DATA_MARKER);
    if (markerIndex === -1) return null;
    const scriptStart = html.lastIndexOf('<script', markerIndex);
    const contentStart = html.indexOf('>', scriptStart) + 1;
    const scriptEnd = html.indexOf('</script>', contentStart);
    if (contentStart <= 0 || scriptEnd === -1) return null;
    try {
        const parsed: unknown = JSON.parse(html.slice(contentStart, scriptEnd));
        return asRecord(parsed);
    } catch {
        return null;
    }
}

const TYPE_LABELS: Record<number, string> = {
    201: 'Apartment',
    203: 'Hostel',
    204: 'Hotel',
    205: 'Motel',
    206: 'Resort',
    214: 'Guest house',
    216: 'Bed and Breakfast',
    220: 'Villa',
};

/** Map a country display name to its ISO country code when possible. */
function countryNameToCode(name: unknown): string | null {
    const raw = asString(name);
    if (!raw) return null;
    if (raw.length === 2) return raw.toUpperCase();
    return COUNTRY_NAME_TO_CODE[raw.toLowerCase()]?.toUpperCase() ?? null;
}

function typeLabel(id: unknown): string | null {
    const numeric = asNumber(id);
    if (numeric === null) return null;
    return TYPE_LABELS[numeric] ?? null;
}

function emptyProperty(): PropertyRecord {
    return {
        featureType: 'property',
        propertyId: null,
        name: null,
        url: null,
        description: null,
        image: null,
        propertyType: null,
        starRating: null,
        reviewScore: null,
        reviewCount: null,
        priceFrom: null,
        priceDisplay: null,
        currency: null,
        address: null,
        district: null,
        city: null,
        countryCode: null,
        latitude: null,
        longitude: null,
        isPreferred: null,
        reviewHighlight: null,
        searchDestination: null,
        sourceUrl: null,
        scrapedAt: new Date().toISOString(),
    };
}

function priceParts(price: Raw | null): { amount: number | null; currency: string | null; display: string | null } {
    if (!price) return { amount: null, currency: null, display: null };
    return {
        amount: asNumber(price.amount),
        currency: asString(price.currency),
        display: asString(price.roundedValue) ?? asString(price.value),
    };
}

function reviewHighlight(node: unknown): ReviewHighlight | null {
    const review = asRecord(node);
    if (!review) return null;
    const text = asString(review.text);
    const author = asString(review.reviewerName);
    const score = asNumber(review.score);
    const countryCode = asString(review.reviewerCountryCode);
    if (!text && !author && score === null) return null;
    return { author, countryCode, score, text };
}

/** Shape used by the search-result and most-booked carousels. */
function fromAccommodationItem(node: Raw): PropertyRecord | null {
    const property = asRecord(node.property);
    const basic = property ? asRecord(property.basic) : null;
    const propertyId = basic ? asNumber(basic.propertyId) : null;
    if (propertyId === null || !basic) return null;

    const location = asRecord(property?.location);
    const ratings = asRecord(property?.ratings);
    const reviews = ratings ? asRecord(ratings.reviews) : null;
    const facilities = ratings ? asRecord(ratings.facilitiesRating) : null;
    const pin = location ? asRecord(location.pin) : null;
    const district = location ? asRecord(location.district) : null;
    const city = location ? asRecord(location.city) : null;
    const programs = asRecord(property?.programs);
    const price = priceParts(asRecord(node.price));

    return {
        ...emptyProperty(),
        propertyId,
        name: asString(basic.name),
        url: absoluteUrl(node.hotelPageUrl),
        description: asString(basic.description),
        image: absoluteUrl(basic.imageUrl),
        propertyType: typeLabel(basic.propertyTypeId),
        starRating: asNumber(facilities?.score),
        reviewScore: asNumber(reviews?.score),
        reviewCount: asNumber(reviews?.count),
        priceFrom: price.amount,
        priceDisplay: price.display,
        currency: price.currency,
        district: asString(location?.districtName) ?? asString(district?.name),
        city: asString(city?.name),
        countryCode: asString(location?.countryCode)?.toUpperCase() ?? null,
        latitude: asNumber(pin?.latitude),
        longitude: asNumber(pin?.longitude),
        isPreferred: asBoolean(programs?.isPreferred),
        reviewHighlight: reviewHighlight(node.review),
    };
}

/** Shape used by hotel-with-facilities carousels. */
function fromFacilitiesItem(node: Raw): PropertyRecord | null {
    const basic = asRecord(node.basicInfo);
    const propertyId = basic ? asNumber(basic.id) : null;
    if (propertyId === null || !basic) return null;

    const name = asRecord(basic.nameTranslation);
    const price = priceParts(asRecord(basic.minPrice));
    const district = asRecord(node.districtTranslation);
    const city = asRecord(node.cityTranslation);
    const country = asRecord(node.countryTranslation);

    return {
        ...emptyProperty(),
        propertyId,
        name: asString(name?.name),
        url: absoluteUrl(node.url),
        address: asString(basic.address),
        propertyType: typeLabel(basic.accommodationTypeId),
        starRating: asNumber(basic.stars),
        reviewScore: asNumber(node.reviewsScore),
        reviewCount: asNumber(node.reviewsCount),
        priceFrom: price.amount,
        priceDisplay: price.display,
        currency: price.currency,
        district: asString(district?.name),
        city: asString(city?.name),
        countryCode: countryNameToCode(country?.name),
    };
}

/** Shape used by rich property carousels. */
function fromPropertyDetails(node: Raw): PropertyRecord | null {
    const basic = asRecord(node.basicPropertyData);
    const propertyId = basic ? asNumber(basic.id) : null;
    if (propertyId === null || !basic) return null;

    const name = asRecord(basic.nameTranslation);
    const city = asRecord(basic.cityTranslation);
    const price = priceParts(asRecord(node.priceDisplayInfo) ?? asRecord(basic.price));
    const block = asRecord(node.positiveReviewBlock);
    const highlight = block ? reviewHighlight({ text: block.reviewText }) : null;

    return {
        ...emptyProperty(),
        propertyId,
        name: asString(name?.name),
        url: absoluteUrl(node.hotelUrl),
        description: asString(node.description),
        image: absoluteUrl(node.imageSrc),
        propertyType: typeLabel(basic.propertyTypeId ?? node.propertyTypeId),
        starRating: asNumber(node.starRating) ?? asNumber(basic.starRating) ?? asNumber(node.stars),
        reviewScore: asNumber(node.totalScore),
        reviewCount: asNumber(node.reviewsCount),
        priceFrom: price.amount,
        priceDisplay: price.display,
        currency: price.currency,
        district: asString(node.districtName),
        city: asString(city?.name),
        countryCode: asString(basic.cc1)?.toUpperCase() ?? null,
        reviewHighlight: highlight,
    };
}

function normalizeProperty(node: Raw): PropertyRecord | null {
    return fromAccommodationItem(node) ?? fromFacilitiesItem(node) ?? fromPropertyDetails(node);
}

const MERGE_FIELDS: (keyof PropertyRecord)[] = [
    'name',
    'url',
    'description',
    'image',
    'propertyType',
    'starRating',
    'reviewScore',
    'reviewCount',
    'priceFrom',
    'priceDisplay',
    'currency',
    'address',
    'district',
    'city',
    'countryCode',
    'latitude',
    'longitude',
    'isPreferred',
    'reviewHighlight',
];

function mergeProperty(target: PropertyRecord, incoming: PropertyRecord): void {
    const dst = target as unknown as Raw;
    const src = incoming as unknown as Raw;
    for (const field of MERGE_FIELDS) {
        const current = dst[field];
        const next = src[field];
        if ((current === null || current === undefined || current === '') && next !== null && next !== undefined && next !== '') {
            dst[field] = next;
        }
    }
    target.sourceUrl = target.sourceUrl ?? incoming.sourceUrl;
}

/** Walk the store and return every distinct property found. */
export function collectProperties(store: Raw, searchDestination: string): PropertyRecord[] {
    const byId = new Map<string, PropertyRecord>();

    const visit = (value: unknown): void => {
        if (Array.isArray(value)) {
            for (const item of value) visit(item);
            return;
        }
        const node = asRecord(value);
        if (!node) return;

        const record = normalizeProperty(node);
        if (record && record.propertyId !== null) {
            const key = String(record.propertyId);
            const existing = byId.get(key);
            if (existing) {
                mergeProperty(existing, record);
            } else {
                record.searchDestination = searchDestination;
                record.sourceUrl = record.url;
                byId.set(key, record);
            }
            return;
        }

        for (const child of Object.values(node)) visit(child);
    };

    visit(store);
    return [...byId.values()];
}

function countryCodeFromUrl(url: string): string | null {
    const match = url.match(/\/(?:city|region|landmark|airport)\/([a-z]{2})\//i);
    return match ? match[1].toUpperCase() : null;
}

/** Collect destination items (cities, regions, landmarks, airports) from the store. */
export function collectDestinations(store: Raw, searchDestination: string): DestinationRecord[] {
    const byUrl = new Map<string, DestinationRecord>();

    const visit = (value: unknown, groupType: string | null): void => {
        if (Array.isArray(value)) {
            for (const item of value) visit(item, groupType);
            return;
        }
        const node = asRecord(value);
        if (!node) return;

        const ownType = asString(node.type);
        if (Array.isArray(node.items)) {
            for (const item of node.items) visit(item, ownType ?? groupType);
            return;
        }

        const url = absoluteUrl(node.destUrl);
        const name = asString(node.name);
        if (url && name) {
            if (!byUrl.has(url)) {
                byUrl.set(url, {
                    featureType: 'destination',
                    name,
                    type: groupType ?? ownType ?? asString(node.landmarkType) ?? null,
                    countryCode: asString(node.cc1)?.toUpperCase() ?? countryCodeFromUrl(url),
                    url,
                    hotelsCount: asNumber(node.hotelsCount),
                    image: absoluteUrl(node.photoUrl),
                    searchDestination,
                    scrapedAt: new Date().toISOString(),
                });
            }
            return;
        }

        for (const child of Object.values(node)) visit(child, groupType);
    };

    visit(store, null);
    return [...byUrl.values()];
}
