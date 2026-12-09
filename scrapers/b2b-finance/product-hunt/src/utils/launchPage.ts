/**
 * Launch page parsing — full product details from a launch page.
 * Ported from the proven LeadzKit method: extract structured product facts
 * and maker info from the page's own structured data (defense-in-depth:
 * multiple extraction strategies, each optional).
 */

import * as cheerio from 'cheerio';

export interface LaunchPageDetails {
    description: string | null;
    websiteUrl: string | null;
    topics: string[];
    upvotes: number | null;
    commentsCount: number | null;
    rating: number | null;
    reviewCount: number | null;
    featuredAt: string | null;
    makerName: string | null;
    makerHeadline: string | null;
    makerUsername: string | null;
    logoUrl: string | null;
    screenshotUrls: string[];
}

function unescapeJsonString(value: string): string {
    try {
        return JSON.parse(`"${value.replace(/"/g, '\\"')}"`) as string;
    } catch {
        return value;
    }
}

function firstMatch(html: string, patterns: RegExp[]): string | null {
    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match?.[1]) return unescapeJsonString(match[1]);
    }
    return null;
}

function firstNumber(html: string, patterns: RegExp[]): number | null {
    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match?.[1] != null) {
            const n = Number(match[1]);
            if (Number.isFinite(n)) return n;
        }
    }
    return null;
}

/** Parse ld+json structured data blocks for product facts. */
function parseStructuredData(html: string): Record<string, unknown> | null {
    const $ = cheerio.load(html);
    const scripts = $('script[type="application/ld+json"]').toArray();
    for (const script of scripts) {
        const text = $(script).contents().text().trim();
        if (!text) continue;
        try {
            const data = JSON.parse(text) as unknown;
            const record = Array.isArray(data) ? data : [data];
            const product = record.find(
                (item) =>
                    item &&
                    typeof item === 'object' &&
                    (Array.isArray((item as Record<string, unknown>)['@type'])
                        ? ((item as Record<string, unknown>)['@type'] as unknown[]).includes('Product')
                        : ['Product', 'WebApplication', 'SoftwareApplication'].includes(
                              String((item as Record<string, unknown>)['@type']),
                          )),
            );
            if (product) return product as Record<string, unknown>;
        } catch {
            /* try next block */
        }
    }
    return null;
}

/**
 * Extract full launch details from a launch page's HTML.
 * Every field is optional — pages vary — and the caller treats all of it as
 * enrichment (never a filter).
 */
export function parseLaunchPage(rawHtml: string): LaunchPageDetails {
    const details: LaunchPageDetails = {
        description: null,
        websiteUrl: null,
        topics: [],
        upvotes: null,
        commentsCount: null,
        rating: null,
        reviewCount: null,
        featuredAt: null,
        makerName: null,
        makerHeadline: null,
        makerUsername: null,
        logoUrl: null,
        screenshotUrls: [],
    };

    if (!rawHtml || rawHtml.length < 500) return details;

    // Product data can appear as raw JSON or as escaped JSON inside an embedded
    // payload. Normalize escapes so one set of matchers handles both forms.
    const html = rawHtml.replace(/\\"/g, '"');

    // 1) Structured product data embedded in the page.
    const productNode = (() => {
        const marker = html.match(/"slug":"[^"]+","product":\{/);
        if (!marker || marker.index === undefined) return null;
        const window = html.slice(marker.index, marker.index + 6000);
        // Best-effort: pull known scalar fields out of the product node window.
        return window;
    })();

    if (productNode) {
        const website = firstMatch(productNode, [/"websiteUrl":"([^"]+)"/, /"cleanUrl":"([^"]+)"/]);
        if (website) {
            details.websiteUrl = website.startsWith('http')
                ? website
                : `https://${website}`;
        }
        const logo = firstMatch(productNode, [/"logoUuid":"([^"]+)"/]);
        if (logo) details.logoUrl = `https://ph-files.imgix.net/${logo}?auto=format`;
    }

    // Maker block (name/headline/username).
    const makerWindow = (() => {
        const marker = html.match(/"makers":\[\{/);
        if (!marker || marker.index === undefined) return null;
        return html.slice(marker.index, marker.index + 1200);
    })();
    if (makerWindow) {
        details.makerName = firstMatch(makerWindow, [/"name":"([^"]+)"/]);
        details.makerHeadline = firstMatch(makerWindow, [/"headline":"([^"]+)"/]);
        details.makerUsername = firstMatch(makerWindow, [/"username":"([^"]+)"/]);
    }

    // Launch score + comments live in the launch-day post node. The full node
    // can sit deeper in the document, so anchor on the score itself rather
    // than scanning a fixed window from the first post marker.
    details.upvotes = firstNumber(html, [/"launchDayScore":(\d+)/, /"votesCount":(\d+)/]);
    // The launch-day post's comment count trails its score ("…latestScore":55,
    // "launchDayScore":55,"commentsCount":1,…).
    const commentsNearby = html.match(/"(?:launchDayScore|latestScore)":\d+,"commentsCount":(\d+)/);
    if (commentsNearby) {
        details.commentsCount = Number(commentsNearby[1]);
    }
    details.featuredAt = firstMatch(html, [/"featuredAt":"([^"]+)"/]);

    // Topic names live in the launch-day post's topic list.
    const topicsBlock = html.match(/"contestTopics":\{[\s\S]{0,4000}?\}\]/);
    const topicNames: string[] = [];
    if (topicsBlock) {
        for (const match of topicsBlock[0].matchAll(/"name":"([^"]+)"/g)) {
            if (match[1]) topicNames.push(unescapeJsonString(match[1]));
        }
    }
    if (topicNames.length) details.topics = [...new Set(topicNames)].slice(0, 6);

    // 2) Schema.org structured data as a robust fallback / complement.
    const ld = parseStructuredData(html);
    if (ld) {
        if (!details.description && typeof ld.description === 'string') {
            details.description = ld.description;
        }
        if (!details.websiteUrl && typeof ld.url === 'string') {
            details.websiteUrl = ld.url;
        }
        if (ld.aggregateRating && typeof ld.aggregateRating === 'object') {
            const agg = ld.aggregateRating as Record<string, unknown>;
            const value = Number(agg.ratingValue);
            if (Number.isFinite(value)) details.rating = value;
            const count = Number(agg.ratingCount);
            if (Number.isFinite(count)) details.reviewCount = count;
        }
        if (Array.isArray(ld.screenshot)) {
            details.screenshotUrls = (ld.screenshot as unknown[])
                .filter((s): s is string => typeof s === 'string')
                .slice(0, 5);
        }
        if (!details.makerName && Array.isArray(ld.author) && ld.author.length) {
            const first = ld.author[0] as Record<string, unknown>;
            if (typeof first?.name === 'string') details.makerName = first.name;
        }
        if (typeof ld.datePublished === 'string' && !details.featuredAt) {
            details.featuredAt = ld.datePublished;
        }
    }

    // 3) Meta description as a last resort.
    if (!details.description) {
        const $ = cheerio.load(html);
        const metaDesc =
            $('meta[property="og:description"]').attr('content') ||
            $('meta[name="description"]').attr('content') ||
            null;
        if (metaDesc) details.description = metaDesc.trim();
    }

    return details;
}

/** Extract the launch post ID from a Product Hunt product/post URL, when present. */
export function extractPostIdFromUrl(url: string): string | null {
    const byPost = url.match(/\/posts?\/[^/]*?(\d{4,})(?:[/?#]|$)/);
    if (byPost) return byPost[1];
    const byIdParam = url.match(/[?&]post_id=(\d+)/);
    if (byIdParam) return byIdParam[1];
    return null;
}

/** Extract the product slug from a Product Hunt product/post URL, when present. */
export function extractProductSlugFromUrl(url: string): string | null {
    const match = url.match(/producthunt\.com\/(?:products|posts)\/([a-z0-9-]+)/i);
    return match ? match[1] : null;
}
