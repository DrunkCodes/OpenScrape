import type { ActorInput } from '../types.js';
import type { AmazonCountryCode, BestSellerRecord, BestSellersType } from '../types.js';
import type { CheerioAPI } from 'cheerio';
import { buildAmazonUrl, detectCountryFromUrl, getMarketplace } from '../config/countries.js';
import { nowIso, parsePrice, parseRating, parseReviewCount } from '../utils/parsing.js';

const LIST_TYPE_PATH: Record<BestSellersType, string> = {
    BEST_SELLERS: 'bestsellers',
    GIFT_IDEAS: 'giftideas',
    MOST_WISHED_FOR: 'mostwishedfor',
    MOVERS_AND_SHAKERS: 'moversandshakers',
    NEW_RELEASES: 'newreleases',
};

export function resolveBestSellersCategories(input: ActorInput): string[] {
    const categories: string[] = [];

    if (input.bestSellersCategory?.trim()) {
        categories.push(input.bestSellersCategory.trim());
    }

    for (const url of input.bestSellerCategoryUrls ?? []) {
        const resolved = resolveCategoryInput(url);
        if (resolved) categories.push(resolved);
    }

    for (const id of input.bestSellerCategoryIds ?? []) {
        const resolved = resolveCategoryInput(id);
        if (resolved) categories.push(resolved);
    }

    return [...new Set(categories)];
}

export function resolveCategoryInput(input: string): string | null {
    const trimmed = input.trim();
    if (!trimmed) return null;

    if (/^https?:\/\//i.test(trimmed)) {
        try {
            const url = new URL(trimmed);
            const pathMatch = url.pathname.match(
                /\/(?:gp\/bestsellers|Best-Sellers\/zgbs|zgbs)\/?([^/?]*)/i,
            );
            if (pathMatch?.[1]) return pathMatch[1];
            const segments = url.pathname.split('/').filter(Boolean);
            const last = segments[segments.length - 1];
            return last && last !== 'ref' ? last : 'unknown';
        } catch {
            return null;
        }
    }

    if (/^\d+$/.test(trimmed)) return trimmed;
    return trimmed.replace(/^\/+|\/+$/g, '');
}

export function buildBestSellersUrl(
    category: string,
    country: AmazonCountryCode,
    listType: BestSellersType = 'BEST_SELLERS',
    page = 1,
): string {
    const resolved = resolveCategoryInput(category) ?? category.replace(/^\/+|\/+$/g, '');
    const listPath = LIST_TYPE_PATH[listType];

    let url: string;
    if (/^\d+$/.test(resolved)) {
        url = buildAmazonUrl(`/Best-Sellers/zgbs/${resolved}`, country);
    } else if (resolved === 'unknown' || !resolved) {
        url = buildAmazonUrl(`/gp/bestsellers`, country);
    } else {
        url = buildAmazonUrl(`/gp/bestsellers/${resolved}`, country);
    }

    if (listType !== 'BEST_SELLERS' && !/^\d+$/.test(resolved) && resolved !== 'unknown') {
        url = buildAmazonUrl(`/${listPath}/${resolved}`, country);
    }

    if (page <= 1) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}pg=${page}`;
}

export function parseBestSellersPage(
    html: string,
    $: CheerioAPI,
    country: AmazonCountryCode,
    _url: string,
    category: string,
    listType: BestSellersType,
    startRank: number,
): BestSellerRecord[] {
    const marketplace = getMarketplace(country);
    const records: BestSellerRecord[] = [];
    const scrapedAt = nowIso();
    const seen = new Set<string>();

    $('#gridItemRoot, .zg-item-immersion, .p13n-sc-uncoverable-faceout, li.zg-item-immersion').each((index, el) => {
        const node = $(el);
        const link = node.find('a.a-link-normal[href*="/dp/"], a[href*="/dp/"]').first();
        const href = link.attr('href') ?? '';
        const asinMatch = href.match(/\/dp\/([A-Z0-9]{10})/i);
        const asin = asinMatch?.[1]?.toUpperCase();
        if (!asin || seen.has(asin)) return;
        seen.add(asin);

        const title =
            node
                .find('a.a-link-normal[href*="/dp/"][role="link"]:not(.a-text-normal) div[class*="line-clamp"]')
                .first()
                .text()
                .trim() ||
            node.find('[class*="p13n-sc-css-line-clamp"], .p13n-sc-truncate, .zg-text-center-align').first().text().trim() ||
            link.text().trim() ||
            null;

        const priceText =
            node.find('span[class*="p13n-sc-price"]').first().text() ||
            node.find('.a-price:not(.a-text-price) span.a-offscreen').first().text() ||
            node.find('.p13n-sc-price').first().text();
        const price = parsePrice(priceText);
        const rating = parseRating(node.find('.a-icon-alt').first().text());
        const reviewCount = parseReviewCount(node.find('.a-size-small').first().text());
        const imageUrl = node.find('img').attr('src') ?? null;
        const rankText = node.find('.zg-badge-text, .aok-float-left.zg-badge-text, .a-badge-text').first().text();
        const rankMatch = rankText.match(/#(\d+)/);
        const rank = rankMatch ? parseInt(rankMatch[1], 10) : startRank + index + 1;

        records.push({
            featureType: 'best_sellers',
            country,
            scrapedAt,
            url: `https://${marketplace.domain}/dp/${asin}`,
            asin,
            title,
            price,
            currency: marketplace.currency,
            rating,
            reviewCount,
            rank,
            imageUrl,
            listType,
            category: resolveCategoryInput(category) ?? category,
        });
    });

    if (!records.length) {
        for (const match of html.matchAll(/\/dp\/([A-Z0-9]{10})/gi)) {
            const asin = match[1].toUpperCase();
            if (seen.has(asin)) continue;
            seen.add(asin);
            records.push({
                featureType: 'best_sellers',
                country,
                scrapedAt,
                url: `https://${marketplace.domain}/dp/${asin}`,
                asin,
                title: null,
                price: null,
                currency: marketplace.currency,
                rating: null,
                reviewCount: null,
                rank: startRank + records.length + 1,
                imageUrl: null,
                listType,
                category: resolveCategoryInput(category) ?? category,
            });
        }
    }

    return records;
}

export function hasNextBestSellersPage(html: string, currentPage: number): boolean {
    return new RegExp(`pg=${currentPage + 1}`, 'i').test(html) || /class="a-last"[^>]*>\s*<a/i.test(html);
}

export function countryFromBestSellersUrl(url: string): AmazonCountryCode | null {
    return detectCountryFromUrl(url);
}
