import type { CheerioAPI } from 'cheerio';
import { buildMarketplaceUrl, getMarketplace } from '../config/countries.js';
import type { AmazonCountryCode, ProductHit, SourceMode } from '../types.js';
import { parsePrice, parseRating, parseReviewCount } from '../utils/parsing.js';

export function buildSearchUrl(keyword: string, country: AmazonCountryCode, page: number): string {
    const params = new URLSearchParams();
    const trimmed = keyword.trim();
    const isAsin = /^[A-Z0-9]{10}$/i.test(trimmed);
    params.set('k', isAsin ? trimmed.toUpperCase() : trimmed);
    if (page > 1) params.set('page', String(page));
    return buildMarketplaceUrl(`/s?${params.toString()}`, country);
}

export function parseSearchResults(
    html: string,
    $: CheerioAPI,
    country: AmazonCountryCode,
    keyword: string,
    startPosition: number,
): ProductHit[] {
    const marketplace = getMarketplace(country);
    const results: ProductHit[] = [];
    const seen = new Set<string>();

    $('[data-component-type="s-search-result"], .s-result-item[data-asin]').each((_index, el) => {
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
        const ratingText =
            node.find('span[aria-label*="out of"]').first().attr('aria-label') ??
            node.find('.a-icon-alt').first().text();

        results.push({
            asin,
            title,
            price: parsePrice(priceText),
            rating: parseRating(ratingText),
            reviewCount: parseReviewCount(
                node.find('[aria-label*="ratings"]').first().attr('aria-label') ??
                    node.find('.a-size-base.s-underline-text').first().text(),
            ),
            url: `https://${marketplace.domain}/dp/${asin}`,
            position: startPosition + results.length + 1,
            sourceMode: 'keyword' as SourceMode,
            keyword,
        });
    });

    // Fallback: scan for product identifiers when the layout changed but results are present.
    if (!results.length) {
        for (const match of html.matchAll(/data-asin=["']([A-Z0-9]{10})["']/gi)) {
            const asin = match[1].toUpperCase();
            if (asin === '0000000000' || seen.has(asin)) continue;
            seen.add(asin);
            results.push({
                asin,
                title: null,
                price: null,
                rating: null,
                reviewCount: null,
                url: `https://${marketplace.domain}/dp/${asin}`,
                position: startPosition + results.length + 1,
                sourceMode: 'keyword',
                keyword,
            });
        }
    }

    return results;
}

/** The marketplace renders "no results" pages with this marker. */
export function isNoResultsPage(html: string): boolean {
    return /no results for|did not match any products|s-no-result/i.test(html);
}
