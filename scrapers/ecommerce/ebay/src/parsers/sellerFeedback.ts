import type { CheerioAPI } from 'cheerio';
import type { EbayCountryCode, FeedbackRatingFilter, SellerFeedbackRecord } from '../types.js';
import { sellerFeedbackUrl } from '../config/countries.js';
import {
    decodeHtmlEntities,
    extractItemIdFromUrl,
    nowIso,
    parseReviewCount,
    truncateText,
} from '../utils/parsing.js';
import { FEEDBACK_WAIT_SELECTOR } from '../utils/html.js';

const PERIOD_PARAMS: Record<string, string | undefined> = {
    all: undefined,
    '1-month': 'LAST_30_DAYS',
    '6-months': 'LAST_180_DAYS',
    '12-months': 'LAST_365_DAYS',
};

const RATING_PARAMS: Record<FeedbackRatingFilter, string | undefined> = {
    all: undefined,
    positive: 'POSITIVE',
    neutral: 'NEUTRAL',
    negative: 'NEGATIVE',
};

export interface SellerFeedbackUrlOptions {
    period?: string;
    ratingFilter?: FeedbackRatingFilter;
    productId?: string;
}

export function buildSellerFeedbackUrl(
    username: string,
    country: EbayCountryCode,
    page: number,
    options: SellerFeedbackUrlOptions = {},
): string {
    const params = new URLSearchParams();
    const period = PERIOD_PARAMS[options.period ?? 'all'];
    if (period) params.set('period', period);

    const rating = RATING_PARAMS[options.ratingFilter ?? 'all'];
    if (rating) params.set('filter', `feedback_type:${rating}`);

    if (options.productId?.trim()) {
        params.set('item_id', options.productId.trim());
    }

    if (page > 1) params.set('page_id', String(page));

    const query = params.toString();
    const base = sellerFeedbackUrl(username, country);
    return query ? `${base}?${query}` : base;
}

function normalizeFeedbackType(text: string | null | undefined): string | null {
    if (!text) return null;
    const lower = text.toLowerCase();
    if (lower.includes('positive')) return 'Positive';
    if (lower.includes('neutral')) return 'Neutral';
    if (lower.includes('negative')) return 'Negative';
    return text.trim() || null;
}

function parseFeedbackFromEmbedded(html: string, seller: string, url: string, country: EbayCountryCode): SellerFeedbackRecord[] {
    const records: SellerFeedbackRecord[] = [];
    const scrapedAt = nowIso();
    const seen = new Set<string>();

    for (const block of html.matchAll(
        /"feedbackId"\s*:\s*"([^"]+)"([\s\S]{0,2500})/gi,
    )) {
        const feedbackId = block[1];
        if (seen.has(feedbackId)) continue;
        seen.add(feedbackId);

        const slice = block[2];
        let comment: string | null = null;
        const commentMatch =
            slice.match(/"commentText"\s*:\s*"((?:\\.|[^"\\])*)"/i) ??
            slice.match(/"comment"\s*:\s*"((?:\\.|[^"\\])*)"/i) ??
            slice.match(/"text"\s*:\s*"((?:\\.|[^"\\])*)"/i);
        if (commentMatch) {
            try {
                comment = JSON.parse(`"${commentMatch[1]}"`);
            } catch {
                comment = commentMatch[1].replace(/\\"/g, '"');
            }
        }

        const feedbackType =
            normalizeFeedbackType(slice.match(/"feedbackRating"\s*:\s*"([^"]+)"/i)?.[1]) ??
            normalizeFeedbackType(slice.match(/"commentType"\s*:\s*"([^"]+)"/i)?.[1]) ??
            normalizeFeedbackType(slice.match(/"rating"\s*:\s*"([^"]+)"/i)?.[1]);

        const itemId = slice.match(/"itemId"\s*:\s*"(\d+)"/)?.[1] ?? null;
        let title: string | null = null;
        const titleMatch = slice.match(/"itemTitle"\s*:\s*"((?:\\.|[^"\\])*)"/i);
        if (titleMatch) {
            try {
                title = JSON.parse(`"${titleMatch[1]}"`);
            } catch {
                title = titleMatch[1].replace(/\\"/g, '"');
            }
        }

        records.push({
            featureType: 'seller_feedback',
            country,
            scrapedAt,
            url,
            seller,
            feedbackId,
            feedbackComment: truncateText(decodeHtmlEntities(comment ?? ''), 1000),
            feedbackType,
            rating: null,
            feedbackDate: slice.match(/"commentTime"\s*:\s*\{[^}]*"value"\s*:\s*"([^"]+)"/)?.[1] ??
                slice.match(/"commentTime"\s*:\s*"([^"]+)"/)?.[1] ??
                null,
            itemId,
            title: truncateText(title, 500),
        });
    }

    return records;
}

export function parseSellerFeedbackPage(
    html: string,
    $: CheerioAPI,
    seller: string,
    country: EbayCountryCode,
    url: string,
): SellerFeedbackRecord[] {
    const scrapedAt = nowIso();
    const records: SellerFeedbackRecord[] = [];
    const seen = new Set<string>();

    const cardSelectors = [
        '.card__body',
        '.fdbk-container__card',
        '.fdbk-container__details',
        'tr.fdbk',
        '.fdbk-item',
        '[data-testid="feedback-card"]',
        '.card__comment',
    ];

    for (const selector of cardSelectors) {
        $(selector).each((_, el) => {
            const node = $(el);
            const comment = truncateText(
                decodeHtmlEntities(
                    node
                        .find(
                            '.fdbk-container__details__comment, .fdbk-comment, .card__comment, .fdbk-detail__comment, td:last-child, p',
                        )
                        .first()
                        .text()
                        .replace(/\s+/g, ' ')
                        .trim(),
                ),
                1000,
            );
            if (!comment || comment.length < 3) return;

            const typeText = node
                .find('.fdbk-container__details__info__icon, .fdbk-detail-seller-rating, .icon')
                .first()
                .attr('aria-label');
            const feedbackType =
                normalizeFeedbackType(typeText) ??
                normalizeFeedbackType(node.find('.fdbk-detail-seller-rating').text()) ??
                normalizeFeedbackType(node.text());

            const itemLink = node.find('a[href*="/itm/"]').first();
            const itemHref = itemLink.attr('href') ?? '';
            const itemId = extractItemIdFromUrl(itemHref);
            const title = truncateText(itemLink.text().replace(/\s+/g, ' ').trim(), 500);

            const dateText = node
                .find('.fdbk-container__details__info__divide__time, .fdbk-detail-seller-info, time')
                .first()
                .text()
                .replace(/\s+/g, ' ')
                .trim();

            const feedbackId =
                node.attr('data-feedback-id') ??
                node.attr('id') ??
                `${seller}-${itemId ?? 'na'}-${records.length}`;

            if (seen.has(feedbackId)) return;
            seen.add(feedbackId);

            records.push({
                featureType: 'seller_feedback',
                country,
                scrapedAt,
                url,
                seller,
                feedbackId,
                feedbackComment: comment,
                feedbackType,
                rating: parseReviewCount(node.find('.star-rating').attr('aria-label')?.match(/(\d)/)?.[1]),
                feedbackDate: dateText || null,
                itemId,
                title: title || null,
            });
        });

        if (records.length) break;
    }

    if (!records.length) {
        records.push(...parseFeedbackFromEmbedded(html, seller, url, country));
    }

    if (!records.length) {
        for (const match of html.matchAll(/"commentText"\s*:\s*"((?:\\.|[^"\\])*)"/gi)) {
            let comment: string | null = null;
            try {
                comment = JSON.parse(`"${match[1]}"`);
            } catch {
                comment = match[1].replace(/\\"/g, '"');
            }
            if (!comment?.trim()) continue;
            records.push({
                featureType: 'seller_feedback',
                country,
                scrapedAt,
                url,
                seller,
                feedbackId: `${seller}-${records.length}`,
                feedbackComment: truncateText(decodeHtmlEntities(comment), 1000),
                feedbackType: null,
                rating: null,
                feedbackDate: null,
                itemId: null,
                title: null,
            });
            if (records.length >= 100) break;
        }
    }

    return records;
}

export function hasNextFeedbackPage(html: string, currentPage: number): boolean {
    return (
        new RegExp(`[?&]page_id=${currentPage + 1}(?:&|$)`, 'i').test(html) ||
        /aria-label=["']Go to next page["']/i.test(html) ||
        /class=["'][^"']*pagination__next[^"']*["'][^>]*href=/i.test(html)
    );
}

export { FEEDBACK_WAIT_SELECTOR };
