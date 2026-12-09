import { getBusinessArrayFromPreview, parsePlacePreview } from '../parsers/place.js';
import { parseInlineReviews } from '../parsers/reviews.js';
import type { FeatureType, NormalizedInput, PlaceRecord, ReviewRecord } from '../types.js';
import { extractEmailsFromHtml, mergeEmails } from './email.js';
import type { MapsClient } from './mapsClient.js';
import { isGoogleMapsUrl, parseMapsUrl } from './url.js';

export interface LoadedPlace {
    place: PlaceRecord;
    reviews: ReviewRecord[];
}

export interface EnrichedPlaceResult {
    place: PlaceRecord;
    reviews: ReviewRecord[];
}

function reviewOptionsForPlace(
    place: PlaceRecord,
    input: NormalizedInput,
    maxReviews: number,
    sourceUrl: string | null,
) {
    return {
        placeId: place.placeId,
        placeTitle: place.title,
        placeUrl: place.placeUrl,
        sourceUrl,
        maxReviews,
        minRating: input.minReviewRating,
        includeImages: input.includeReviewImages,
        includeOwnerResponses: input.includeOwnerResponses,
        includeRaw: input.includeRaw,
    };
}

async function attachEmails(
    client: MapsClient,
    place: PlaceRecord,
    input: NormalizedInput,
    pageHtml?: string,
): Promise<void> {
    if (!input.fetchEmails) return;

    const fromPage = pageHtml ? extractEmailsFromHtml(pageHtml) : [];
    let fromWebsite: string[] = [];
    if (place.website) {
        const siteHtml = await client.fetchWebsiteHtml(place.website);
        if (siteHtml) fromWebsite = extractEmailsFromHtml(siteHtml);
    }

    place.emails = mergeEmails(fromPage, fromWebsite);
}

/** Website-first email discovery with optional Maps page HTML (no authenticated preview). */
export async function enrichPlaceEmails(
    client: MapsClient,
    place: PlaceRecord,
    input: NormalizedInput,
): Promise<void> {
    if (!input.fetchEmails) return;

    const [pageHtml, siteHtml] = await Promise.all([
        client.fetchPlacePageHtml(place),
        place.website ? client.fetchWebsiteHtml(place.website) : Promise.resolve(null),
    ]);

    const fromPage = pageHtml ? extractEmailsFromHtml(pageHtml) : [];
    const fromWebsite = siteHtml ? extractEmailsFromHtml(siteHtml) : [];
    place.emails = mergeEmails(fromPage, fromWebsite);
}

/** Fast path: single preview request with kgId (hours, phone, description). */
export async function loadBasicPlaceDetails(
    client: MapsClient,
    place: PlaceRecord,
    input: NormalizedInput,
    featureType: PlaceRecord['featureType'],
): Promise<PlaceRecord> {
    if (!place.dataId || place.latitude == null || place.longitude == null) {
        return place;
    }

    const preview = await client.fetchPlacePreview({
        dataId: place.dataId,
        title: place.title ?? 'place',
        latitude: place.latitude,
        longitude: place.longitude,
        kgId: place.kgId,
        language: input.language,
        country: input.country,
    });

    return parsePlacePreview(preview, {
        featureType,
        sourceUrl: place.placeUrl,
        includeRaw: input.includeRaw,
        includeImages: input.includeImages,
        seed: place,
    });
}

/** Rich path: place page + authenticated preview (reviews + full details). */
export async function loadEnrichedPlace(
    client: MapsClient,
    place: PlaceRecord,
    input: NormalizedInput,
    featureType: PlaceRecord['featureType'],
    options: { includeReviews?: boolean; maxReviews?: number } = {},
): Promise<EnrichedPlaceResult> {
    const { preview, pageHtml } = await client.fetchRichPlacePreview(place, input.language, input.country);
    const business = getBusinessArrayFromPreview(preview);
    const record = parsePlacePreview(preview, {
        featureType,
        sourceUrl: place.placeUrl,
        includeRaw: input.includeRaw,
        includeImages: input.includeImages,
        seed: place,
    });

    await attachEmails(client, record, input, pageHtml);

    let reviews: ReviewRecord[] = [];
    if (options.includeReviews) {
        reviews = parseInlineReviews(
            business,
            reviewOptionsForPlace(record, input, options.maxReviews ?? input.searchMaxReviewsPerPlace, record.placeUrl),
        );
    }

    return { place: record, reviews };
}

export async function loadPlaceFromUrl(
    client: MapsClient,
    rawUrl: string,
    input: NormalizedInput,
    featureType: FeatureType,
): Promise<LoadedPlace> {
    const resolved = await client.resolveUrl(rawUrl.trim());
    if (!isGoogleMapsUrl(resolved)) {
        throw new Error('Not a Google Maps URL');
    }

    const parsed = parseMapsUrl(resolved);
    const seed: Partial<PlaceRecord> = {
        title: parsed.title,
        dataId: parsed.dataId,
        placeId: parsed.placeId,
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        kgId: parsed.kgId,
        placeUrl: resolved,
        sourceUrl: resolved,
    };

    const maxReviews = featureType === 'review' ? input.reviewsPerPlace : input.maxReviewsPerPlace;
    const wantsReviews =
        featureType === 'review' || (featureType === 'place' && input.fetchReviewsOnDetails);

    if (wantsReviews && parsed.dataId && parsed.latitude != null && parsed.longitude != null) {
        const enriched = await loadEnrichedPlace(
            client,
            { ...seed, featureType } as PlaceRecord,
            input,
            featureType,
            { includeReviews: wantsReviews, maxReviews },
        );
        return {
            place: enriched.place,
            reviews: enriched.reviews.slice(0, maxReviews),
        };
    }

    const body = await client.fetchPlaceByUrl(resolved, input.language, input.country);
    const business = getBusinessArrayFromPreview(body);
    const place = parsePlacePreview(body, {
        featureType,
        sourceUrl: resolved,
        includeRaw: input.includeRaw,
        includeImages: input.includeImages,
        seed,
    });

    if (input.fetchEmails) {
        await enrichPlaceEmails(client, place, input);
    }

    let reviews = wantsReviews
        ? parseInlineReviews(business, reviewOptionsForPlace(place, input, maxReviews, resolved))
        : [];

    reviews = reviews.slice(0, maxReviews);
    return { place, reviews };
}

export async function loadReviewsForPlace(
    client: MapsClient,
    place: PlaceRecord,
    input: NormalizedInput,
): Promise<ReviewRecord[]> {
    if (!place.dataId || place.latitude == null || place.longitude == null) {
        return [];
    }

    try {
        const { reviews } = await loadEnrichedPlace(client, place, input, place.featureType, {
            includeReviews: true,
            maxReviews: input.searchMaxReviewsPerPlace,
        });
        return reviews.slice(0, input.searchMaxReviewsPerPlace);
    } catch {
        return [];
    }
}