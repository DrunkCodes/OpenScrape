/**
 * Venue normalizer.
 *
 * Two record shapes reach us — one from the curated market collections and the
 * full catalog, one from geo-radius discovery. Both are folded into the same
 * flat, lead-ready record so downstream consumers never have to care which
 * feature produced a row. Never invents values: missing data stays null / [].
 */

import { PRICE_TIER_SYMBOLS } from '../config/constants.js';
import type { FeatureType, RatingSource, VenueRecord } from '../types.js';
import { emptyVenue } from '../types.js';

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

function num(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
    return null;
}

function bool(value: unknown): boolean | null {
    if (typeof value === 'boolean') return value;
    if (value === 0 || value === 1) return value === 1;
    return null;
}

/** Pull a named block out of the content list (about, why_we_like_it, …). */
function contentBlock(content: unknown, name: string): string | null {
    for (const item of asArray(content)) {
        const block = asObject(item);
        if (!block) continue;
        if (str(block.name) === name) {
            const body = str(block.body);
            if (body) return body;
        }
    }
    return null;
}

const RESOLUTION_PREFERENCE: Array<{ ratio: string; size: string }> = [
    { ratio: '16:9', size: '800' },
    { ratio: '4:3', size: '800' },
    { ratio: '1:1', size: '800' },
    { ratio: '16:9', size: '400' },
    { ratio: '4:3', size: '400' },
    { ratio: '1:1', size: '400' },
];

/** Collect image URLs in a stable, useful order (larger, wider crops first). */
function collectImages(responsive: unknown): string[] {
    const root = asObject(responsive);
    if (!root) return [];

    const ordered: string[] = [];
    const byResolution = asObject(root.urls_by_resolution);
    if (byResolution) {
        for (const [, resolutions] of Object.entries(byResolution)) {
            const sizes = asObject(resolutions);
            if (!sizes) continue;
            for (const preference of RESOLUTION_PREFERENCE) {
                const bucket = asObject(sizes[preference.size]);
                const candidate = bucket ? str(bucket[preference.ratio]) : null;
                if (candidate) ordered.push(candidate);
            }
        }
    }

    const originals = asObject(root.originals);
    if (originals) {
        for (const [, value] of Object.entries(originals)) {
            const candidate = str(asObject(value)?.url);
            if (candidate) ordered.push(candidate);
        }
    }

    return [...new Set(ordered)];
}

/** Photo URLs carried on the reservation template of a geo-radius record. */
function templateImages(templates: unknown): string[] {
    const root = asObject(templates);
    if (!root) return [];
    const out: string[] = [];
    for (const [, value] of Object.entries(root)) {
        for (const image of asArray(asObject(value)?.images)) {
            const candidate = str(image);
            if (candidate) out.push(candidate);
        }
    }
    return [...new Set(out)];
}

function priceSymbol(tier: number | null, fallback: string | null): string | null {
    if (tier == null) return fallback;
    const symbol = PRICE_TIER_SYMBOLS[Math.min(Math.max(Math.floor(tier), 1), 4)];
    return symbol ?? fallback;
}

function ratingsFromRater(rater: unknown): { rating: number | null; reviewCount: number | null; all: RatingSource[] } {
    const all: RatingSource[] = [];
    for (const entry of asArray(rater)) {
        const block = asObject(entry);
        if (!block) continue;
        all.push({
            source: str(block.name),
            score: num(block.score),
            scale: num(block.scale),
            count: num(block.total),
        });
    }
    const primary = all.find((entry) => (entry.source ?? '').toLowerCase() === 'resy') ?? all[0] ?? null;
    const rating = primary?.score != null ? Math.round(primary.score * 100) / 100 : null;
    return { rating, reviewCount: primary?.count ?? null, all };
}

export interface ParseContext {
    featureType: FeatureType;
    marketCode?: string | null;
    marketLabel?: string | null;
    searchKeyword?: string | null;
    searchIndex?: number | null;
    scrapedAt: string;
}

/**
 * Normalize one raw venue payload into a flat record.
 * Accepts either the collection/catalog shape or a geo-radius wrapper.
 */
export function parseVenue(raw: unknown, ctx: ParseContext): VenueRecord {
    const wrapper = asObject(raw);
    if (!wrapper) return { ...emptyVenue(ctx.featureType), scrapedAt: ctx.scrapedAt };

    // Geo-radius records wrap the venue next to its reservation template.
    const venue = asObject(wrapper.venue) ?? wrapper;
    const templates = asObject(wrapper.venue) ? wrapper.templates : null;

    const record = emptyVenue(ctx.featureType);
    record.scrapedAt = ctx.scrapedAt;

    const ids = asObject(venue.id);
    record.venueId = ids ? num(ids.resy) : num(venue.id);
    record.googlePlaceId = ids ? str(ids.google) : null;
    record.foursquareId = ids ? str(ids.foursquare) : null;

    record.name = str(venue.name);
    record.slug = str(venue.url_slug);
    record.cuisine = str(venue.type);
    record.deepLink = str(asObject(venue.links)?.deep);

    const location = asObject(venue.location);
    const geo = asObject(location?.geo);
    record.addressLine1 = str(location?.address_1);
    record.addressLine2 = str(location?.address_2);
    record.crossStreet1 = str(location?.cross_street_1);
    record.crossStreet2 = str(location?.cross_street_2);
    record.neighborhood = str(location?.neighborhood);
    record.city = str(location?.locality) ?? str(location?.name);
    record.region = str(location?.region);
    record.postCode = str(location?.postal_code);
    record.country = str(location?.country);
    record.countryCode = str(location?.country_iso3166);
    record.latitude = num(location?.latitude) ?? num(geo?.lat);
    record.longitude = num(location?.longitude) ?? num(geo?.lon);
    record.marketCode = str(location?.code) ?? ctx.marketCode ?? null;

    const citySlug = str(location?.url_slug);
    const webLink = str(asObject(venue.links)?.web);
    record.url =
        webLink ??
        (citySlug && record.slug ? `https://resy.com/cities/${citySlug}/venues/${record.slug}` : null);
    record.sourceUrl = record.url;

    record.formattedAddress =
        [
            record.addressLine1,
            record.addressLine2,
            record.neighborhood,
            record.city,
            record.region,
            record.postCode,
        ]
            .filter(Boolean)
            .join(', ') || null;

    record.description = contentBlock(venue.content, 'about');
    record.whyWeLikeIt = contentBlock(venue.content, 'why_we_like_it');
    record.needToKnow = contentBlock(venue.content, 'need_to_know');
    record.tagline = contentBlock(venue.content, 'tagline');
    record.fromTheVenue = contentBlock(venue.content, 'from_the_venue');
    record.pickupDescription = contentBlock(venue.content, 'pickup_description');

    const tier = num(venue.price_range_id) ?? num(venue.price_range);
    record.priceTierId = tier;
    record.currencySymbol = str(venue.currency_symbol) ?? str(asObject(venue.currency)?.symbol);
    record.currencyCode = str(asObject(venue.currency)?.code) ?? str(asObject(venue.locale)?.currency);
    record.timeZone = str(asObject(venue.locale)?.time_zone) ?? str(location?.time_zone);
    record.priceRange = priceSymbol(tier, null);

    const fromRater = ratingsFromRater(venue.rater);
    const directRating = num(venue.rating);
    const directReviews = num(venue.total_ratings);
    record.rating =
        fromRater.rating ?? (directRating != null ? Math.round(directRating * 100) / 100 : null);
    record.reviewCount = fromRater.reviewCount ?? directReviews;
    record.ratingsBySource = fromRater.all.length
        ? fromRater.all
        : directRating != null
          ? [{ source: 'Resy', score: record.rating, scale: 5, count: directReviews }]
          : [];

    record.collections = asArray(venue.collections)
        .map((entry) => str(asObject(entry)?.short_name) ?? str(asObject(entry)?.name))
        .filter((value): value is string => Boolean(value));
    record.collectionSlugs = asArray(venue.collections)
        .map((entry) => str(asObject(entry)?.collection_slug))
        .filter((value): value is string => Boolean(value));
    record.globalDiningAccess = bool(venue.is_global_dining_access);
    record.globalDiningAccessOnly = bool(venue.is_global_dining_access_only);
    // Market identifier the venue belongs to.
    record.locationId = num(location?.id);

    // Group and availability blocks — carried on geo-radius rows.
    const venueGroup = asObject(venue.venue_group);
    record.venueGroupId = num(venueGroup?.id);
    record.venueGroupName = str(venueGroup?.name);
    const waitlist = asObject(venue.waitlist);
    record.waitlistAvailable = bool(waitlist?.available);
    record.waitlistLabel = str(waitlist?.label);
    record.averageBillSize = num(venue.average_bill_size);

    const images = [...collectImages(venue.responsive_images), ...templateImages(templates)];
    record.imageUrls = images;
    record.photoUrl = images[0] ?? null;

    record.marketLabel = ctx.marketLabel ?? null;
    record.searchKeyword = ctx.searchKeyword ?? null;
    record.searchIndex = ctx.searchIndex ?? null;

    return record;
}

/** Stable dedupe key for a record. */
export function venueKey(record: VenueRecord): string | null {
    if (record.venueId != null) return `id:${record.venueId}`;
    if (record.slug) return `slug:${record.slug}`;
    if (record.url) return `url:${record.url}`;
    if (record.name) return `name:${record.name.toLowerCase()}`;
    return null;
}
