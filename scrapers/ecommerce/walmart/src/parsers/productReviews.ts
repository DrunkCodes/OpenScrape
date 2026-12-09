import type { CheerioAPI } from 'cheerio';
import type { ActorInput, ReviewRecord, WalmartCountryCode } from '../types.js';
import { listingRecordDefaults, parseNextData } from './listingShared.js';
import { nowIso, parsePrice } from '../utils/parsing.js';

interface RawReview {
    reviewId?: string;
    rating?: number;
    reviewTitle?: string;
    reviewText?: string;
    reviewSubmissionTime?: string;
    userNickname?: string;
    positiveFeedback?: number;
    negativeFeedback?: number;
    media?: Array<{ mediaType?: string; normalUrl?: string; thumbnailUrl?: string }>;
    photos?: string[];
    badges?: Array<{ glassBadge?: { id?: string; text?: string } }>;
    features?: Array<{ name?: string; value?: string }>;
}

interface ReviewsModule {
    customerReviews?: RawReview[];
    reviews?: RawReview[];
    averageOverallRating?: number;
    roundedAverageOverallRating?: number;
    totalReviewCount?: number;
}

interface ProductReviewContext {
    itemId: string;
    productTitle: string | null;
    productBrand: string | null;
    productPrice: number | null;
    productUrl: string;
    productAverageRating: number | null;
    productReviewCount: number | null;
}

export function extractProductReviewContext(html: string, itemId: string, country: WalmartCountryCode): ProductReviewContext {
    const data = parseNextData(html) as any;
    const pageData = data?.props?.pageProps?.initialData?.data;
    const product = pageData?.product ?? {};
    const reviewsModule = findReviewsModule(pageData);
    const domain = country === 'CA' ? 'https://www.walmart.ca' : 'https://www.walmart.com';

    const avg =
        reviewsModule?.averageOverallRating ??
        reviewsModule?.roundedAverageOverallRating ??
        product?.averageRating ??
        product?.rating ??
        null;

    return {
        itemId,
        productTitle: product?.name ?? null,
        productBrand: product?.brand ?? null,
        productPrice: parsePrice(String(product?.priceInfo?.currentPrice?.price ?? '')),
        productUrl: product?.canonicalUrl?.startsWith('http')
            ? product.canonicalUrl
            : `${domain}/ip/${itemId}`,
        productAverageRating: avg != null ? Number(avg) || null : null,
        productReviewCount: reviewsModule?.totalReviewCount ?? product?.numberOfReviews ?? null,
    };
}

function findReviewsModule(pageData: any): ReviewsModule | null {
    if (!pageData || typeof pageData !== 'object') return null;

    const candidates: unknown[] = [
        pageData.reviews,
        pageData.product?.reviews,
        pageData.productDetails?.reviews,
        pageData.idml?.reviews,
    ];

    for (const mod of candidates) {
        if (!mod || typeof mod !== 'object') continue;
        const m = mod as ReviewsModule;
        if (Array.isArray(m.customerReviews) && m.customerReviews.length) return m;
        if (Array.isArray(m.reviews) && m.reviews.length) return m;
        if (m.totalReviewCount != null || m.averageOverallRating != null) return m;
    }

    return deepFindReviewsModule(pageData);
}

function deepFindReviewsModule(node: unknown, depth = 0): ReviewsModule | null {
    if (!node || typeof node !== 'object' || depth > 8) return null;

    if (Array.isArray(node)) {
        for (const item of node) {
            const found = deepFindReviewsModule(item, depth + 1);
            if (found) return found;
        }
        return null;
    }

    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj.customerReviews) && obj.customerReviews.length) {
        return obj as ReviewsModule;
    }

    for (const value of Object.values(obj)) {
        const found = deepFindReviewsModule(value, depth + 1);
        if (found) return found;
    }

    return null;
}

export function parseProductReviewsPage(
    html: string,
    _$: CheerioAPI,
    itemId: string,
    country: WalmartCountryCode,
    sortBy: ActorInput['reviewsSortBy'] = 'recommended',
): ReviewRecord[] {
    const data = parseNextData(html) as any;
    const pageData = data?.props?.pageProps?.initialData?.data;
    const reviewsModule = findReviewsModule(pageData);
    const rawReviews: RawReview[] = reviewsModule?.customerReviews ?? reviewsModule?.reviews ?? [];

    if (!rawReviews.length) return [];

    const ctx = extractProductReviewContext(html, itemId, country);
    const mapped = rawReviews.map((review) => mapReviewRecord(review, ctx, country));

    return sortReviews(mapped, sortBy);
}

function mapReviewRecord(review: RawReview, ctx: ProductReviewContext, country: WalmartCountryCode): ReviewRecord {
    const photos = extractReviewPhotos(review);
    const verifiedPurchase = (review.badges ?? []).some(
        (b) =>
            b?.glassBadge?.id === 'VerifiedPurchaser' ||
            /verified purchase/i.test(String(b?.glassBadge?.text ?? '')),
    );
    const purchasedVariant = (review.features ?? [])
        .map((f) => (f?.name && f?.value ? `${f.name}: ${f.value}` : f?.value))
        .filter(Boolean)
        .join(', ') || null;

    return {
        ...listingRecordDefaults(country, ctx.productUrl),
        featureType: 'product_reviews',
        scrapedAt: nowIso(),
        itemId: ctx.itemId,
        brand: ctx.productBrand,
        price: ctx.productPrice,
        title: review.reviewTitle ?? null,
        text: review.reviewText ?? null,
        rating: Number(review.rating) || 0,
        reviewId: review.reviewId ? String(review.reviewId) : null,
        author: review.userNickname ?? null,
        reviewDate: review.reviewSubmissionTime ?? null,
        verifiedPurchase,
        helpfulVotes: review.positiveFeedback ?? null,
        photos,
        purchasedVariant,
        url: ctx.productUrl,
        productAverageRating: ctx.productAverageRating,
        reviewCount: ctx.productReviewCount,
    };
}

function extractReviewPhotos(review: RawReview): string[] {
    const urls = new Set<string>();

    for (const photo of review.photos ?? []) {
        if (photo) urls.add(String(photo));
    }

    for (const media of review.media ?? []) {
        if (media?.mediaType && media.mediaType !== 'IMAGE') continue;
        const url = media?.normalUrl || media?.thumbnailUrl;
        if (url) urls.add(url.split('?')[0]);
    }

    return [...urls];
}

function parseReviewDate(value: string | null | undefined): number {
    if (!value) return 0;
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
    const m = value.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2])).getTime();
    return 0;
}

function sortReviews(reviews: ReviewRecord[], sortBy: ActorInput['reviewsSortBy']): ReviewRecord[] {
    const copy = [...reviews];
    switch (sortBy) {
        case 'newest':
            return copy.sort((a, b) => parseReviewDate(b.reviewDate) - parseReviewDate(a.reviewDate));
        case 'oldest':
            return copy.sort((a, b) => parseReviewDate(a.reviewDate) - parseReviewDate(b.reviewDate));
        case 'highest':
            return copy.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
        case 'lowest':
            return copy.sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0));
        default:
            return copy;
    }
}
