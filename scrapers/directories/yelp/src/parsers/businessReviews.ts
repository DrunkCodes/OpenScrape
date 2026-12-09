import type { BusinessReviewRecord, OwnerResponse, ReviewAuthor } from '../types.js';
import { parseGraphQLResponse } from '../utils/graphqlClient.js';
import { GRAPHQL_OPERATION_NAMES } from '../config/graphqlOperations.js';

export interface ParsedReviewData {
    reviewId: string | null;
    encBizId: string | null;
    bizId: string | null;
    businessName: string | null;
    rating: number;
    text: string | null;
    date: string | null;
    author: ReviewAuthor;
    photos: string[];
    isElite: boolean | null;
    checkInCount: number | null;
    usefulCount: number | null;
    ownerResponse: OwnerResponse | null;
    url: string;
}

export interface ReviewFeedPageInfo {
    hasNextPage: boolean;
    endCursor: string | null;
}

export interface ReviewFeedParseResult {
    reviews: ParsedReviewData[];
    pageInfo: ReviewFeedPageInfo;
    totalReviewCount: number | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function asArray<T = unknown>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
}

function pickString(...values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim();
        if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
    return null;
}

function pickNumber(...values: unknown[]): number | null {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value === 'string' && value.trim()) {
            const parsed = parseFloat(value.replace(/,/g, ''));
            if (Number.isFinite(parsed)) return parsed;
        }
    }
    return null;
}

function extractBusinessRoot(payload: unknown): Record<string, unknown> | null {
    const items = Array.isArray(payload) ? payload : [payload];

    for (const item of items) {
        const record = asRecord(item);
        const business = asRecord(record?.data)?.business;
        if (business) return business as Record<string, unknown>;
    }

    const parsed = parseGraphQLResponse(payload, GRAPHQL_OPERATION_NAMES.GetBusinessReviewFeed);
    const business = asRecord(parsed.data)?.business;
    if (business) return business as Record<string, unknown>;

    const root = asRecord(payload);
    return asRecord(root?.business) ?? asRecord(asRecord(root?.data)?.business);
}

function parseReviewPhotos(raw: unknown): string[] {
    const urls: string[] = [];

    for (const item of asArray(raw)) {
        const record = asRecord(item);
        if (!record) continue;

        const direct = pickString(record.url, record.photoUrl);
        if (direct?.startsWith('http')) {
            urls.push(direct);
            continue;
        }

        const photoUrl = record.photoUrl;
        if (typeof photoUrl === 'string' && photoUrl.startsWith('http')) {
            urls.push(photoUrl);
            continue;
        }

        const photoUrlRecord = asRecord(photoUrl);
        const nested = pickString(photoUrlRecord?.url, photoUrlRecord?.photoUrl);
        if (nested?.startsWith('http')) {
            urls.push(nested);
        }
    }

    return urls;
}

function parseOwnerResponse(node: Record<string, unknown>): OwnerResponse | null {
    const comment =
        asRecord(node.bizOwnerPublicComment) ??
        asRecord(node.publicComment) ??
        asRecord(node.businessOwnerReply) ??
        asRecord(node.bizUserPublicComment) ??
        asRecord(node.ownerResponse);

    if (!comment) return null;

    const textObj = asRecord(comment.text);
    const text = pickString(textObj?.full, comment.text, comment.comment, comment.message);
    const date = pickString(
        asRecord(comment.createdAt)?.localDateTimeForBusiness,
        asRecord(comment.createdAt)?.utcDateTime,
        asRecord(comment.createdAt)?.localDateTime,
        asRecord(comment.timeCreated)?.utcDateTime,
        comment.utcDateTime,
        comment.timeCreated,
    );

    if (!text && !date) return null;
    return { text: text ?? null, date: date ?? null };
}

function parseAuthor(raw: unknown): ReviewAuthor {
    const author = asRecord(raw) ?? {};

    const encid = pickString(author.encid, author.userId);

    const profilePhoto = asRecord(author.profilePhoto);
    const photoUrl = pickString(
        author.profilePhotoUrl,
        profilePhoto?.photoUrl,
        profilePhoto?.url,
        author.photoUrl,
    );

    return {
        name: pickString(author.displayName, author.name),
        profileUrl: encid ? `https://www.yelp.com/user_details?userid=${encid}` : null,
        reviewCount: pickNumber(author.reviewCount),
        photoUrl: typeof photoUrl === 'string' && photoUrl.startsWith('http') ? photoUrl : null,
        location: pickString(author.displayLocation, author.location),
    };
}

function buildReviewUrl(
    businessUrl: string | undefined,
    businessAlias: string | null,
    reviewEncId: string | null,
): string {
    if (businessUrl && reviewEncId) {
        const separator = businessUrl.includes('?') ? '&' : '?';
        return `${businessUrl}${separator}hrid=${reviewEncId}`;
    }

    if (businessAlias && reviewEncId) {
        return `https://www.yelp.com/biz/${businessAlias}?hrid=${reviewEncId}`;
    }

    return businessUrl ?? '';
}

function parseReviewNode(
    node: Record<string, unknown>,
    businessUrl?: string,
    businessFallback?: { encBizId: string | null; alias: string | null; name: string | null },
): ParsedReviewData | null {
    const ratingRaw = pickNumber(node.rating);
    if (ratingRaw == null || ratingRaw < 1 || ratingRaw > 5) return null;

    const reviewEncId = pickString(node.encid, node.reviewId, node.id);
    const business = asRecord(node.business);
    const encBizId = pickString(business?.encid, businessFallback?.encBizId);
    const bizId = pickString(business?.alias, businessFallback?.alias);
    const businessName = pickString(business?.name, businessFallback?.name);

    const textObj = asRecord(node.text);
    const text = pickString(textObj?.full, node.text, textObj?.text);

    const createdAt = asRecord(node.createdAt);
    const date = pickString(
        createdAt?.localDateTimeForBusiness,
        createdAt?.utcDateTime,
        createdAt?.localDateTime,
        node.date,
    );

    const feedback = asRecord(node.feedback);
    const usefulCount = pickNumber(feedback?.usefulCount);
    const funnyCount = pickNumber(feedback?.funnyCount) ?? 0;
    const coolCount = pickNumber(feedback?.coolCount) ?? 0;
    const reactionTotal =
        usefulCount != null ? usefulCount + funnyCount + coolCount : usefulCount;

    const author = parseAuthor(node.author);
    const eliteYears = asArray(asRecord(node.author)?.eliteYears);
    const isElite =
        typeof asRecord(node.author)?.isElite === 'boolean'
            ? (asRecord(node.author)?.isElite as boolean)
            : eliteYears.length > 0
              ? true
              : null;

    return {
        reviewId: reviewEncId,
        encBizId,
        bizId,
        businessName,
        rating: Math.round(ratingRaw),
        text: text ?? null,
        date: date ?? null,
        author,
        photos: parseReviewPhotos(node.businessPhotos ?? node.photos),
        isElite,
        checkInCount: pickNumber(node.checkInCount, asRecord(node.author)?.checkInCount),
        usefulCount: reactionTotal ?? usefulCount,
        ownerResponse: parseOwnerResponse(node),
        url: buildReviewUrl(businessUrl, bizId, reviewEncId),
    };
}

/** Parse GetBusinessReviewFeed GraphQL response including pagination metadata. */
export function parseBusinessReviewFeed(
    payload: unknown,
    businessUrl?: string,
): ReviewFeedParseResult {
    const business = extractBusinessRoot(payload);
    if (!business) {
        return {
            reviews: [],
            pageInfo: { hasNextPage: false, endCursor: null },
            totalReviewCount: null,
        };
    }

    const businessFallback = {
        encBizId: pickString(business.encid, business.encBizId),
        alias: pickString(business.alias),
        name: pickString(business.name),
    };

    const reviewsContainer = asRecord(business.reviews);
    const edges = asArray(reviewsContainer?.edges);
    const reviews: ParsedReviewData[] = [];

    for (const edge of edges) {
        const node = asRecord(asRecord(edge)?.node);
        if (!node) continue;
        const parsed = parseReviewNode(node, businessUrl, businessFallback);
        if (parsed) reviews.push(parsed);
    }

    const pageInfoRecord = asRecord(reviewsContainer?.pageInfo);
    const endCursor = pickString(pageInfoRecord?.endCursor);
    const hasNextPage =
        pageInfoRecord?.hasNextPage === true ||
        (pageInfoRecord?.hasNextPage !== false && Boolean(endCursor) && reviews.length > 0);

    const totalReviewCount =
        pickNumber(business.reviewCount, business.totalReviewCount) ??
        pickNumber(reviewsContainer?.totalCount);

    return {
        reviews,
        pageInfo: {
            hasNextPage,
            endCursor,
        },
        totalReviewCount,
    };
}

/** Parse Yelp review GraphQL/HTML into review records. */
export function parseBusinessReviews(
    payload: unknown,
    businessUrl?: string,
): ParsedReviewData[] {
    return parseBusinessReviewFeed(payload, businessUrl).reviews;
}

/** Convert parsed review data into a dataset row (without business contact enrichment). */
export function toBusinessReviewRecord(
    review: ParsedReviewData,
    locale: string,
    scrapedAt: string,
    contact?: {
        businessName?: string | null;
        businessPhone?: string | null;
        businessWebsite?: string | null;
        businessRating?: number | null;
    },
): BusinessReviewRecord {
    return {
        featureType: 'business_reviews',
        locale,
        scrapedAt,
        url: review.url,
        reviewId: review.reviewId,
        encBizId: review.encBizId,
        bizId: review.bizId,
        businessName: contact?.businessName ?? review.businessName,
        businessPhone: contact?.businessPhone ?? null,
        businessWebsite: contact?.businessWebsite ?? null,
        businessRating: contact?.businessRating ?? null,
        rating: review.rating,
        text: review.text,
        date: review.date,
        author: review.author,
        photos: review.photos,
        isElite: review.isElite,
        checkInCount: review.checkInCount,
        usefulCount: review.usefulCount,
        ownerResponse: review.ownerResponse,
    };
}
