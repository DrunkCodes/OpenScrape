/**
 * Mapping layer: turns Foursquare's own published place facts into the flat,
 * documented dataset row. Only the fields listed in the dataset schema are
 * produced — no raw payloads, no source dumps, no internal structures.
 */

import type { FeatureType, PlaceHour, PlaceRecord, PlaceReview } from '../types.js';

/** Loose shape of one place object as published by Foursquare. */
export interface RawPlace {
    fsq_id?: string;
    name?: string;
    description?: string;
    tel?: string;
    website?: string;
    email?: string;
    social_media?: { facebook_id?: string; instagram?: string; twitter?: string } | null;
    location?: {
        address?: string;
        formatted_address?: string;
        cross_street?: string;
        locality?: string;
        region?: string;
        postcode?: string;
        country?: string;
        address_extended?: string;
        dma?: string;
    } | null;
    geocodes?: { main?: { latitude?: number; longitude?: number } } | null;
    categories?: Array<{ id?: number | string; name?: string }> | null;
    distance?: number;
    link?: string;
    timezone?: string;
    rating?: number;
    stats?: { total_ratings?: number; total_tips?: number; total_photos?: number } | null;
    price?: number;
    hours?: {
        display?: string;
        open_now?: boolean;
        regular?: Array<{ day?: number | string; open?: string; close?: string }> | null;
    } | null;
    photos?: Array<{ prefix?: string; suffix?: string; width?: number; height?: number }> | null;
    tips?: Array<{
        id?: string;
        created_at?: string;
        text?: string;
        likes?: { count?: number } | null;
        loggers?: Array<{ name?: string; first_name?: string; last_name?: string }> | null;
    }> | null;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function dayName(day: number | string | undefined): string {
    if (typeof day === 'number' && day >= 1 && day <= 7) return DAY_NAMES[day - 1];
    if (typeof day === 'string') {
        const trimmed = day.trim();
        const numeric = Number.parseInt(trimmed, 10);
        if (Number.isFinite(numeric) && numeric >= 1 && numeric <= 7 && String(numeric) === trimmed) {
            return DAY_NAMES[numeric - 1];
        }
        const three = trimmed.slice(0, 3).toLowerCase();
        const match = DAY_NAMES.find((name) => name.toLowerCase() === three);
        if (match) return match;
        return trimmed.slice(0, 12);
    }
    return 'Unknown';
}

/** "0900" → "09:00", "2400"/"0000" → "00:00" (closing at midnight). */
function clock(value: string | undefined): string {
    const raw = (value ?? '').trim();
    if (!/^\d{1,4}$/.test(raw)) return raw || 'n/a';
    const padded = raw.padStart(4, '0');
    const hour = padded.slice(0, 2) === '24' ? '00' : padded.slice(0, 2);
    return `${hour}:${padded.slice(2)}`;
}

function mapHours(hours: RawPlace['hours']): PlaceHour[] | null {
    const regular = hours?.regular;
    if (!Array.isArray(regular) || !regular.length) return null;
    const mapped: PlaceHour[] = [];
    for (const slot of regular) {
        if (!slot) continue;
        mapped.push({
            day: dayName(slot.day),
            open: clock(slot.open),
            close: clock(slot.close),
        });
    }
    return mapped.length ? mapped : null;
}

function mapCategories(place: RawPlace): { primary: string; all: string[] } {
    const all: string[] = [];
    for (const category of place.categories ?? []) {
        const name = (category?.name ?? '').trim();
        if (name && !all.includes(name)) all.push(name);
    }
    return { primary: all[0] ?? 'Local business', all };
}

function mapSocials(media: RawPlace['social_media']): { urls: string[]; profiles: Record<string, string> } {
    const urls: string[] = [];
    const profiles: Record<string, string> = {};
    if (!media) return { urls, profiles };

    const add = (platform: string, value: string | undefined, build: (handle: string) => string) => {
        const handle = (value ?? '').trim();
        if (!handle) return;
        const url = /^https?:\/\//i.test(handle) ? handle : build(handle.replace(/^@/, ''));
        urls.push(url);
        profiles[platform] = url;
    };

    add('facebook', media.facebook_id, (h) => `https://www.facebook.com/${h}`);
    add('instagram', media.instagram, (h) => `https://www.instagram.com/${h}`);
    add('twitter', media.twitter, (h) => `https://twitter.com/${h}`);

    return { urls, profiles };
}

function mapPhotos(place: RawPlace): string[] | null {
    const photos = place.photos;
    if (!Array.isArray(photos) || !photos.length) return null;
    const urls: string[] = [];
    for (const photo of photos.slice(0, 12)) {
        if (photo?.prefix && photo?.suffix) {
            urls.push(`${photo.prefix}${600}x400${photo.suffix}`);
        }
    }
    return urls.length ? urls : null;
}

/** Map tips/reviews defensively — only the documented fields are kept. */
export function mapTips(
    tips: Array<{
        id?: string;
        created_at?: string;
        text?: string;
        likes?: { count?: number } | null;
        loggers?: Array<{ name?: string; first_name?: string; last_name?: string }> | null;
    }>,
): PlaceReview[] {
    const reviews: PlaceReview[] = [];
    for (const tip of tips ?? []) {
        const text = (tip?.text ?? '').trim();
        if (!text) continue;
        const logger = tip?.loggers?.[0];
        const author =
            (logger?.name ?? '').trim() ||
            [logger?.first_name, logger?.last_name].filter(Boolean).join(' ').trim() ||
            null;
        reviews.push({
            author: author || null,
            text,
            date: tip?.created_at ?? null,
            likes: typeof tip?.likes?.count === 'number' ? tip.likes.count : null,
            url: null,
        });
    }
    return reviews;
}

export interface MapContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchLocation?: string | null;
    includePremium?: boolean;
}

/**
 * Build one dataset row. Nothing is invented: a field stays empty when the
 * source does not publish it, so downstream lead filters stay trustworthy.
 */
export function mapPlace(place: RawPlace, ctx: MapContext): PlaceRecord {
    const { primary, all } = mapCategories(place);
    const media = mapSocials(place.social_media);
    const location = place.location ?? {};
    const geocode = place.geocodes?.main ?? {};

    const ratingRaw = typeof place.rating === 'number' ? place.rating : null;
    const rating = ratingRaw === null ? null : Math.round(ratingRaw * 10) / 10;
    const reviewCount =
        typeof place.stats?.total_ratings === 'number'
            ? place.stats.total_ratings
            : typeof place.stats?.total_tips === 'number'
              ? place.stats.total_tips
              : null;

    const address =
        (location.formatted_address ?? '').trim() ||
        [(location.address ?? '').trim(), (location.locality ?? '').trim(), (location.region ?? '').trim()]
            .filter(Boolean)
            .join(', ') ||
        null;

    const email = (place.email ?? '').trim() || null;

    const record: PlaceRecord = {
        placeId: String(place.fsq_id ?? '').trim(),
        name: (place.name ?? '').trim() || 'Unnamed place',
        category: primary,
        categories: all.length > 1 ? all : undefined,
        address: address || null,
        street: (location.address ?? '').trim() || null,
        city: (location.locality ?? '').trim() || null,
        state: (location.region ?? '').trim() || null,
        postalCode: (location.postcode ?? '').trim() || null,
        country: (location.country ?? '').trim() || null,
        countryCode: null,
        phone: (place.tel ?? '').trim() || null,
        website: (place.website ?? '').trim() || null,
        email,
        emails: email ? [email] : null,
        socials: media.urls.length ? media.urls : null,
        socialProfiles: Object.keys(media.profiles).length ? media.profiles : null,
        latitude: typeof geocode.latitude === 'number' ? geocode.latitude : null,
        longitude: typeof geocode.longitude === 'number' ? geocode.longitude : null,
        rating,
        ratingFormatted: rating === null ? null : `${rating} / 10`,
        reviewCount,
        price: typeof place.price === 'number' ? place.price : null,
        description: (place.description ?? '').trim() || null,
        hours: mapHours(place.hours),
        photos: mapPhotos(place),
        reviews: null,
        timezone: (place.timezone ?? '').trim() || null,
        distanceMeters: typeof place.distance === 'number' ? Math.round(place.distance) : null,
        foursquareUrl: (place.link ?? '').trim() || null,

        hasPhone: false,
        hasWebsite: false,
        hasEmail: Boolean(email),
        hasHours: false,
        detailsFetched: false,
        leadDetailsEnriched: false,
        premiumFieldsAvailable: null,

        featureType: ctx.featureType,
        searchQuery: ctx.searchQuery ?? null,
        searchLocation: ctx.searchLocation ?? null,
        collectedAt: new Date().toISOString(),
    };

    return refreshTags(record);
}

/** Refresh the contactability tags from the current field values. */
export function refreshTags(record: PlaceRecord): PlaceRecord {
    record.hasPhone = Boolean(record.phone && record.phone.trim());
    record.hasWebsite = Boolean(record.website && record.website.trim());
    record.hasEmail = Boolean(
        (record.email && record.email.trim()) || (Array.isArray(record.emails) && record.emails.length > 0),
    );
    record.hasHours = Boolean(Array.isArray(record.hours) && record.hours.length > 0);
    record.leadDetailsEnriched =
        record.hasPhone || record.hasWebsite || record.hasEmail || Boolean(record.socials?.length);
    return record;
}
