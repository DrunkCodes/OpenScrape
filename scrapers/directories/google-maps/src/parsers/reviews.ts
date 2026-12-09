import { getNth } from '../utils/array.js';
import type { ReviewRecord } from '../types.js';

function firstNonEmpty(...values: Array<unknown>): string | null {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
}

function reviewAuthorName(el: unknown[]): string | null {
    return firstNonEmpty(
        getNth<string>(el, 1, 4, 5, 0),
        getNth<string>(el, 1, 4, 4),
        getNth<string>(el, 0, 1),
    );
}

function reviewRating(el: unknown[]): number | null {
    const value =
        getNth<number>(el, 2, 0, 0) ?? getNth<number>(el, 2, 0) ?? getNth<number>(el, 1, 0, 0) ?? null;
    return value != null ? Math.round(value) : null;
}

function reviewText(el: unknown[]): string | null {
    const raw = firstNonEmpty(
        getNth<string>(el, 2, 15, 0, 0),
        getNth<string>(el, 2, 15, 0),
        getNth<string>(el, 3, 0),
    );
    if (!raw) return null;
    return raw
        .replace(/^\d(?:\.\d)?\/\d\s*\n+/, '')
        .replace(/^\d(?:\.\d)?\s*stars?\s*\n+/i, '')
        .trim() || null;
}

function reviewRelativeDate(el: unknown[]): string | null {
    return firstNonEmpty(
        getNth<string>(el, 1, 6),
        getNth<string>(el, 3, 3),
        getNth<string>(el, 2, 1, 3, 8, 0),
    );
}

function reviewPublishedAt(el: unknown[]): string | null {
    const micros = getNth<number>(el, 1, 2) ?? getNth<number>(el, 1, 3);
    if (!micros || micros < 1_000_000_000_000) return null;
    return new Date(micros / 1000).toISOString();
}

function reviewImages(el: unknown[], includeImages: boolean): string[] {
    if (!includeImages) return [];
    const imgs = getNth<unknown[]>(el, 2, 2) ?? [];
    const out: string[] = [];
    for (const img of imgs) {
        const url = getNth<string>(img, 1, 6, 0);
        if (url) out.push(url);
    }
    return out;
}

function ownerResponse(el: unknown[], includeOwnerResponses: boolean): { text: string | null; date: string | null } {
    if (!includeOwnerResponses) return { text: null, date: null };
    const block = getNth<unknown[]>(el, 3);
    if (!Array.isArray(block) || block[1] == null) return { text: null, date: null };
    return {
        text: firstNonEmpty(getNth<string>(block, 14, 1, 0), getNth<string>(block, 14, 0, 0)),
        date: reviewRelativeDate(block),
    };
}

function unwrapReviewElement(item: unknown): unknown[] | null {
    let current: unknown = item;
    for (let depth = 0; depth < 6; depth += 1) {
        if (!Array.isArray(current) || !current.length) return null;
        const author = reviewAuthorName(current);
        const text = reviewText(current);
        if (author && text && !author.startsWith('http') && !text.startsWith('http')) {
            return current;
        }
        current = current[0];
    }
    return null;
}

function discoverReviewPools(business: unknown[]): unknown[][] {
    const pools: unknown[][] = [];
    const seen = new Set<unknown[]>();

    const addPool = (pool: unknown[] | undefined) => {
        if (!Array.isArray(pool) || !pool.length || seen.has(pool)) return;
        seen.add(pool);
        pools.push(pool);
    };

    addPool(getNth<unknown[]>(business, 175, 9, 0, 0));
    addPool(getNth<unknown[]>(business, 175, 9, 0));
    addPool(getNth<unknown[]>(business, 175, 9));

    const block175 = getNth<unknown[]>(business, 175);
    if (Array.isArray(block175)) {
        for (const entry of block175) {
            if (Array.isArray(entry)) addPool(entry);
        }
    }

    return pools;
}

function isValidReview(authorName: string | null, text: string | null): boolean {
    if (!authorName || !text) return false;
    if (authorName.startsWith('http') || text.startsWith('http')) return false;
    if (text.length < 3) return false;
    return true;
}

export function parseInlineReviews(
    business: unknown[],
    options: {
        placeId?: string | null;
        placeTitle?: string | null;
        placeUrl?: string | null;
        sourceUrl?: string | null;
        maxReviews?: number;
        minRating?: number | null;
        includeImages?: boolean;
        includeOwnerResponses?: boolean;
        includeRaw?: boolean;
    } = {},
): ReviewRecord[] {
    const pools = discoverReviewPools(business);
    const reviews: ReviewRecord[] = [];
    const seen = new Set<string>();

    for (const pool of pools) {
        for (const item of pool) {
            if (options.maxReviews != null && reviews.length >= options.maxReviews) break;

            const el = unwrapReviewElement(item);
            if (!el) continue;

            const authorName = reviewAuthorName(el);
            const rating = reviewRating(el);
            const text = reviewText(el);
            if (!isValidReview(authorName, text)) continue;
            if (options.minRating != null && (rating ?? 0) < options.minRating) continue;

            const reviewId = getNth<string>(el, 0) ?? `${authorName}|${text!.slice(0, 40)}`;
            if (seen.has(reviewId)) continue;
            seen.add(reviewId);

            const owner = ownerResponse(el, options.includeOwnerResponses ?? true);

            reviews.push({
                featureType: 'review',
                reviewId,
                placeId: options.placeId ?? null,
                placeTitle: options.placeTitle ?? null,
                placeUrl: options.placeUrl ?? null,
                authorName,
                authorUrl: getNth<string>(el, 1, 4, 2, 0) ?? null,
                authorPhoto: getNth<string>(el, 1, 4, 5, 1) ?? getNth<string>(el, 1, 2, 0) ?? null,
                rating,
                text,
                textTranslated: getNth<string>(el, 2, 15, 1, 0) ?? null,
                relativeDate: reviewRelativeDate(el),
                publishedAt: reviewPublishedAt(el),
                likes: getNth<number>(el, 4, 1) ?? null,
                images: reviewImages(el, options.includeImages ?? true),
                ownerResponse: owner.text,
                ownerResponseDate: owner.date,
                language: getNth<string>(el, 2, 14, 0) ?? null,
                sourceUrl: options.sourceUrl ?? null,
                scrapedAt: new Date().toISOString(),
                raw: options.includeRaw ? { el } : undefined,
            });
        }
    }

    return reviews;
}

export function parseRpcReviews(
    raw: string,
    options: Parameters<typeof parseInlineReviews>[1] = {},
): ReviewRecord[] {
    const cleaned = raw.replace(/^\)\]\}'\n?/, '').trim();
    let data: unknown;
    try {
        data = JSON.parse(cleaned);
    } catch {
        return [];
    }

    const pool = Array.isArray(data) && Array.isArray(data[2]) ? data[2] : [];
    if (!pool.length) return [];

    const reviews: ReviewRecord[] = [];

    for (const item of pool) {
        if (options.maxReviews != null && reviews.length >= options.maxReviews) break;
        const el = Array.isArray(item) ? item : null;
        if (!el) continue;

        const authorName = reviewAuthorName(el);
        const rating = reviewRating(el);
        const text = reviewText(el);
        if (!isValidReview(authorName, text)) continue;
        if (options.minRating != null && (rating ?? 0) < options.minRating) continue;

        const owner = ownerResponse(el, options.includeOwnerResponses ?? true);
        reviews.push({
            featureType: 'review',
            reviewId: getNth<string>(el, 0) ?? null,
            placeId: options.placeId ?? null,
            placeTitle: options.placeTitle ?? null,
            placeUrl: options.placeUrl ?? null,
            authorName,
            authorUrl: getNth<string>(el, 1, 4, 2, 0) ?? null,
            authorPhoto: getNth<string>(el, 1, 4, 5, 1) ?? null,
            rating,
            text,
            textTranslated: getNth<string>(el, 2, 15, 1, 0) ?? null,
            relativeDate: reviewRelativeDate(el),
            publishedAt: reviewPublishedAt(el),
            likes: getNth<number>(el, 4, 1) ?? null,
            images: reviewImages(el, options.includeImages ?? true),
            ownerResponse: owner.text,
            ownerResponseDate: owner.date,
            language: getNth<string>(el, 2, 14, 0) ?? null,
            sourceUrl: options.sourceUrl ?? null,
            scrapedAt: new Date().toISOString(),
        });
    }

    return reviews;
}