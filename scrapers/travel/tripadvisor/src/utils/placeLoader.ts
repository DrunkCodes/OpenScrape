/** Convert parsed page data into normalized, flat business records. */
import type { TripadvisorClient } from '../clients/tripadvisorClient.js';
import { BASE_URL, FETCH_PROFILES } from '../config/constants.js';
import {
    addressCountry,
    addressToString,
    cuisineList,
    detectCategory,
    extractIds,
    parseFoodEstablishment,
    parseHotel,
    parseLodgingBusiness,
    parseLocalBusiness,
    ratingToNumber,
} from '../parsers/html.js';
import type { BusinessLike, FoodEstablishment, Hotel, LocalBusiness } from '../parsers/jsonld.js';
import type { BusinessRecord, Category } from '../types.js';
import { extractEmailsFromHtml, extractWebsitesFromHtml, normalizeWebsiteUrl } from './email.js';

type JsonLdBusiness = FoodEstablishment | Hotel | LocalBusiness;

export interface RecordOptions {
    category?: Category | null;
    marketLabel?: string | null;
    sourceUrl?: string | null;
    featureType?: BusinessRecord['featureType'];
}

/** Resolve a business link into a full URL, or null when it is not usable. */
function toAbsoluteUrl(rawUrl: string | null | undefined): string | null {
    const trimmed = rawUrl?.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    if (trimmed.startsWith('/')) return `${BASE_URL}${trimmed}`;
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function baseRecord(url: string | null, opts: RecordOptions): BusinessRecord {
    return {
        featureType: opts.featureType ?? 'listing',
        name: null,
        category: opts.category ?? null,
        url,
        telephone: null,
        email: null,
        emails: [],
        website: null,
        websites: [],
        address: null,
        city: null,
        region: null,
        postalCode: null,
        country: null,
        latitude: null,
        longitude: null,
        rating: null,
        reviewCount: null,
        priceRange: null,
        cuisine: [],
        description: null,
        geoId: null,
        placeId: null,
        marketLabel: opts.marketLabel ?? null,
        sourceUrl: opts.sourceUrl ?? url,
        scrapedAt: new Date().toISOString(),
    };
}

function applyJsonLd(record: BusinessRecord, item: BusinessLike): BusinessRecord {
    record.name = item.name ?? record.name;
    // Entries on a market page often carry a site-relative link.
    record.url = toAbsoluteUrl(item.url) ?? record.url;
    record.telephone = item.telephone ?? record.telephone;
    record.address = addressToString(item.address) ?? record.address;
    record.city = item.address?.addressLocality ?? record.city;
    record.region = item.address?.addressRegion ?? record.region;
    record.postalCode = item.address?.postalCode ?? record.postalCode;
    record.country = addressCountry(item.address) ?? record.country;
    record.latitude = item.geo?.latitude ?? record.latitude;
    record.longitude = item.geo?.longitude ?? record.longitude;
    record.rating = ratingToNumber(item.aggregateRating?.ratingValue) ?? record.rating;
    record.reviewCount = ratingToNumber(item.aggregateRating?.reviewCount) ?? record.reviewCount;
    record.priceRange = item.priceRange ?? record.priceRange;
    const cuisine = cuisineList(item.servesCuisine);
    if (cuisine.length) record.cuisine = cuisine;
    record.description = item.description ?? record.description;

    // Linked profiles often name the business' own site.
    for (const linked of cuisineList(item.sameAs)) {
        const site = normalizeWebsiteUrl(linked);
        if (site && !record.websites.includes(site)) record.websites.push(site);
    }
    return record;
}

/** Build a record from a business entry found on a listing page. */
export function recordFromListingItem(item: BusinessLike, opts: RecordOptions): BusinessRecord {
    const record = baseRecord(toAbsoluteUrl(item.url), opts);
    record.name = item.name ?? null;
    applyJsonLd(record, item);
    return record;
}

export function pageTitle(html: string): string | null {
    const match = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    if (!match) return null;
    return match[1].split(' - ')[0].replace(/\s+/g, ' ').trim() || null;
}

function parseMetaDescription(html: string): string | null {
    const match =
        html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ??
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    return match ? match[1].replace(/\s+/g, ' ').trim() || null : null;
}

/** Fetch and parse a single business detail page into a flat record. */
export async function loadPlace(
    client: TripadvisorClient,
    url: string,
    opts: RecordOptions = {},
): Promise<BusinessRecord> {
    const { body } = await client.fetchHtml(url, FETCH_PROFILES.detailPage);
    const category = opts.category ?? detectCategory(url) ?? 'restaurant';
    const record = baseRecord(url, { ...opts, category, featureType: 'place' });
    const ids = extractIds(url);
    record.geoId = ids.geoId;
    record.placeId = ids.placeId;

    let item: JsonLdBusiness | null = null;
    if (category === 'restaurant') item = parseFoodEstablishment(body);
    else if (category === 'hotel') item = parseHotel(body) ?? parseLodgingBusiness(body);
    else item = parseLocalBusiness(body) ?? parseFoodEstablishment(body) ?? parseHotel(body);

    if (item) {
        applyJsonLd(record, item);
    } else {
        record.name = pageTitle(body);
    }

    record.description = record.description ?? parseMetaDescription(body);
    record.emails = extractEmailsFromHtml(body);
    record.websites = [...new Set([...record.websites, ...extractWebsitesFromHtml(body)])].slice(0, 5);
    record.email = record.emails[0] ?? null;
    record.website = record.websites[0] ?? null;
    return record;
}

/** Merge an enriched detail record into its listing row, preferring real values. */
const MERGE_FIELDS = [
    'name',
    'telephone',
    'address',
    'city',
    'region',
    'postalCode',
    'country',
    'latitude',
    'longitude',
    'rating',
    'reviewCount',
    'priceRange',
    'description',
    'geoId',
    'placeId',
] as const;

export function mergeRecords(base: BusinessRecord, detail: BusinessRecord): BusinessRecord {
    const merged: BusinessRecord = { ...base };
    const target = merged as unknown as Record<string, unknown>;
    const source = detail as unknown as Record<string, unknown>;
    for (const key of MERGE_FIELDS) {
        const value = source[key];
        if (value !== null && value !== undefined && value !== '') {
            target[key] = value;
        }
    }
    merged.url = detail.url ?? base.url;
    merged.category = detail.category ?? base.category;
    if (detail.cuisine.length) merged.cuisine = detail.cuisine;
    if (detail.emails.length) merged.emails = detail.emails;
    if (detail.websites.length) merged.websites = detail.websites;
    merged.email = merged.emails[0] ?? null;
    merged.website = merged.websites[0] ?? null;
    return merged;
}
