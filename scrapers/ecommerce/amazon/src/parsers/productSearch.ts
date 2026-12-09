import type { CheerioAPI } from 'cheerio';
import type { AmazonCountryCode, SearchDealsFilter, SearchProductCondition, SearchSortBy } from '../types.js';
import { buildAmazonUrl, getMarketplace } from '../config/countries.js';
import { getMetaContent, parsePrice, parseRating, parseReviewCount } from '../utils/parsing.js';
import type { SearchProductRecord } from '../types.js';
import { nowIso } from '../utils/parsing.js';

const SORT_PARAMS: Record<SearchSortBy, string | undefined> = {
    RELEVANCE: undefined,
    LOWEST_PRICE: 'price-asc-rank',
    HIGHEST_PRICE: 'price-desc-rank',
    REVIEWS: 'review-rank',
    NEWEST: 'date-desc-rank',
    BEST_SELLERS: 'exact-aware-popularity-rank',
};

/** US-centric rh filters; other marketplaces may ignore unknown nodes. */
const CONDITION_RH: Record<SearchProductCondition, string | undefined> = {
    ALL: undefined,
    NEW: 'p_n_condition-type:2224367031',
    USED: 'p_n_condition-type:2224367032',
    RENEWED: 'p_n_condition-type:2224367033',
    COLLECTIBLE: 'p_n_condition-type:2224367034',
};

const PRIME_RH = 'p_85:2470955011';
const FOUR_STARS_RH = 'p_72:1248879011';
const ALL_DISCOUNTS_RH = 'p_n_deal_type:23566064011';

export function buildSearchUrl(
    keyword: string,
    country: AmazonCountryCode,
    page: number,
    options: {
        sortBy?: SearchSortBy;
        productCondition?: SearchProductCondition;
        isPrime?: boolean;
        dealsAndDiscounts?: SearchDealsFilter;
        fourStarsAndUp?: boolean;
    },
): string {
    const trimmed = keyword.trim();
    const isAsin = /^[A-Z0-9]{10}$/i.test(trimmed);

    if (options.dealsAndDiscounts === 'TODAYS_DEALS') {
        const offset = Math.max(0, (page - 1) * 30);
        return buildAmazonUrl(`/gp/goldbox?offset=${offset}`, country);
    }

    const params = new URLSearchParams();
    params.set('k', isAsin ? trimmed.toUpperCase() : trimmed);
    if (page > 1) params.set('page', String(page));

    const sort = SORT_PARAMS[options.sortBy ?? 'RELEVANCE'];
    if (sort) params.set('s', sort);

    const rhParts: string[] = [];
    const conditionRh = CONDITION_RH[options.productCondition ?? 'ALL'];
    if (conditionRh) rhParts.push(conditionRh);
    if (options.isPrime) rhParts.push(PRIME_RH);
    if (options.fourStarsAndUp) rhParts.push(FOUR_STARS_RH);
    if (options.dealsAndDiscounts === 'ALL_DISCOUNTS') rhParts.push(ALL_DISCOUNTS_RH);
    if (rhParts.length) params.set('rh', rhParts.join(','));

    return buildAmazonUrl(`/s?${params.toString()}`, country);
}

export function parseSearchResults(
    html: string,
    $: CheerioAPI,
    country: AmazonCountryCode,
    _url: string,
    startPosition: number,
): Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[] {
    const marketplace = getMarketplace(country);
    const results: Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[] = [];
    const seen = new Set<string>();

    $('[data-component-type="s-search-result"], .s-result-item[data-asin]').each((index, el) => {
        const node = $(el);
        const asin = (node.attr('data-asin') ?? '').trim().toUpperCase();
        if (!asin || asin === '0000000000' || seen.has(asin)) return;
        seen.add(asin);

        const title =
            node.find('h2 a span, h2 span.a-text-normal, .a-size-medium.a-color-base.a-text-normal').first().text().trim() ||
            null;

        const priceText =
            node.find('.a-price:not(.a-text-price) span.a-offscreen').first().text() ||
            node.find('.a-price .a-price-whole').first().text();
        const price = parsePrice(priceText);

        const originalPrice = parsePrice(node.find('.a-price.a-text-price span.a-offscreen').first().text());

        const ratingText = node.find('span[aria-label*="out of"]').first().attr('aria-label') ?? node.find('.a-icon-alt').first().text();
        const rating = parseRating(ratingText);
        const reviewCount = parseReviewCount(node.find('[aria-label*="ratings"]').first().attr('aria-label') ?? node.find('.a-size-base.s-underline-text').first().text());

        const imageUrl = node.find('img.s-image').attr('src') ?? getMetaContent(html, 'og:image');
        const isPrime = node.find('.a-icon-prime, i[aria-label*="Prime"]').length > 0 ? true : null;

        results.push({
            country,
            url: `https://${marketplace.domain}/dp/${asin}`,
            asin,
            title,
            price,
            currency: marketplace.currency,
            originalPrice,
            rating,
            reviewCount,
            isPrime,
            imageUrl: imageUrl ?? null,
            position: startPosition + index + 1,
        });
    });

    if (!results.length) {
        for (const match of html.matchAll(/data-asin=["']([A-Z0-9]{10})["']/gi)) {
            const asin = match[1].toUpperCase();
            if (asin === '0000000000' || seen.has(asin)) continue;
            seen.add(asin);
            results.push({
                country,
                url: `https://${marketplace.domain}/dp/${asin}`,
                asin,
                title: null,
                price: null,
                currency: marketplace.currency,
                originalPrice: null,
                rating: null,
                reviewCount: null,
                isPrime: null,
                imageUrl: null,
                position: startPosition + results.length + 1,
            });
        }
    }

    return results;
}

export function hasNextSearchPage(html: string, currentPage: number): boolean {
    const nextLink = html.match(new RegExp(`page=${currentPage + 1}`, 'i'));
    return Boolean(nextLink) || /aria-label=["']Go to next page["']/i.test(html);
}

export function withSearchMeta(records: Omit<SearchProductRecord, 'featureType' | 'scrapedAt'>[]): SearchProductRecord[] {
    const scrapedAt = nowIso();
    return records.map((r) => ({ ...r, featureType: 'product_search' as const, scrapedAt }));
}
