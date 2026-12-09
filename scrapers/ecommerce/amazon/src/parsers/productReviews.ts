import type { CheerioAPI } from 'cheerio';
import type { AmazonCountryCode, ReviewRecord, ReviewsSortBy, ReviewsStarRating } from '../types.js';
import { buildAmazonUrl } from '../config/countries.js';
import { nowIso, parseRating, parseReviewCount } from '../utils/parsing.js';

const STAR_FILTER: Record<ReviewsStarRating, string | undefined> = {
    ALL: undefined,
    '5_STARS': 'five_star',
    '4_STARS': 'four_star',
    '3_STARS': 'three_star',
    '2_STARS': 'two_star',
    '1_STARS': 'one_star',
    POSITIVE: 'positive',
    CRITICAL: 'critical',
};

export function buildReviewsUrl(
    asin: string,
    country: AmazonCountryCode,
    page: number,
    options: {
        sortBy?: ReviewsSortBy;
        starRating?: ReviewsStarRating;
        verifiedPurchasesOnly?: boolean;
    },
): string {
    const params = new URLSearchParams();
    params.set('ie', 'UTF8');
    params.set('reviewerType', 'all_reviews');
    if (page > 1) params.set('pageNumber', String(page));

    if (options.sortBy === 'MOST_RECENT') {
        params.set('sortBy', 'recent');
    }

    const filter = STAR_FILTER[options.starRating ?? 'ALL'];
    if (filter) params.set('filterByStar', filter);

    if (options.verifiedPurchasesOnly) {
        params.set('formatType', 'current_format');
    }

    // Standalone /product-reviews/ often redirects to sign-in; embedded PDP reviews URL is more reliable.
    return buildAmazonUrl(
        `/dp/${asin.toUpperCase()}/ref=cm_cr_dp_d_show_all_btm?${params.toString()}`,
        country,
    );
}

export function parseReviewsPage(
    _html: string,
    $: CheerioAPI,
    asin: string,
    country: AmazonCountryCode,
    url: string,
): ReviewRecord[] {
    const records: ReviewRecord[] = [];
    const scrapedAt = nowIso();

    $('[data-hook="review"], li.review, div.review').each((_, el) => {
        const node = $(el);
        const reviewId = node.attr('id') ?? node.find('[id^="R"]').first().attr('id') ?? null;
        const title = extractReviewTitle(node);
        const body = extractReviewBody(node, $);
        const ratingText = node.find('[data-hook="review-star-rating"] span, .review-rating, i.review-rating').first().text() ||
            node.find('.a-icon-alt').first().text();
        const author = node.find('.a-profile-name, .author').first().text().trim() || null;
        const date = node.find('[data-hook="review-date"], .review-date').first().text().trim() || null;
        const verifiedPurchase = /verified purchase/i.test(node.text()) ? true : null;
        const helpfulVotes = parseReviewCount(node.find('[data-hook="helpful-vote-statement"]').text());

        records.push({
            featureType: 'product_reviews',
            country,
            scrapedAt,
            url,
            asin: asin.toUpperCase(),
            reviewId,
            title,
            body,
            rating: parseRating(ratingText),
            author,
            date,
            verifiedPurchase,
            helpfulVotes,
        });
    });

    return records;
}

export function hasNextReviewsPage(html: string, currentPage: number): boolean {
    return new RegExp(`pageNumber=${currentPage + 1}`, 'i').test(html) || /li class="a-last"[^>]*>\s*<a/i.test(html);
}

const TEASER_TEXT_RE = /brief content visible|full content visible|double tap to read/i;

function extractReviewTitle(node: ReturnType<CheerioAPI>): string | null {
    const candidates = [
        node.find('h5[data-hook="reviewTitle"]').first().text().trim(),
        node.find('[data-hook="reviewTitle"]').first().text().trim(),
        node.find('[data-hook="review-title"] .cr-original-review-content').first().text().trim(),
        node.find('[data-hook="review-title"] span:not(.a-icon-alt)').last().text().trim(),
        node.find('[data-hook="review-title"]').last().text().replace(/\d(\.\d)? out of \d stars/gi, '').trim(),
        node.find('.review-title').first().text().trim(),
    ];
    for (const text of candidates) {
        if (text && !/^\d(\.\d)? out of \d stars$/i.test(text)) return text;
    }
    return null;
}

function extractReviewBody(node: ReturnType<CheerioAPI>, $: CheerioAPI): string | null {
    const parts: string[] = [];
    node.find('[data-hook="reviewText"] span, [data-hook="review-body"] span, [data-hook="review-body"], .review-text-content span, .review-text').each((_, spanEl) => {
        const text = $(spanEl).text().trim();
        if (!text || TEASER_TEXT_RE.test(text) || /^\d(\.\d)? out of \d stars$/i.test(text)) return;
        parts.push(text);
    });

    if (parts.length) {
        return cleanReviewBody([...new Set(parts)].join('\n\n'));
    }

    const fallback =
        node.find('[data-hook="reviewTextContainer"]').text().trim() ||
        node.find('[data-hook="review-body"]').text().trim() ||
        node.find('.review-text-content').text().trim();
    if (fallback) {
        const cleaned = fallback
            .split(/\n+/)
            .map((line) => line.trim())
            .filter((line) => line && !TEASER_TEXT_RE.test(line) && !/^read (more|less)$/i.test(line))
            .join('\n\n');
        return cleanReviewBody(cleaned) || null;
    }

    return null;
}

function cleanReviewBody(text: string): string | null {
    const cleaned = text
        .replace(/(\s*Read more\s*)+(\s*Read less\s*)+$/gi, '')
        .replace(/\n+(Read more|Read less)\s*$/gi, '')
        .trim();
    return cleaned || null;
}
