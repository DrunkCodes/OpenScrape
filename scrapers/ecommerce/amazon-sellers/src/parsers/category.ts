import type { CheerioAPI } from 'cheerio';
import { getMarketplace } from '../config/countries.js';
import type { AmazonCountryCode, ProductHit, SourceMode } from '../types.js';
import { parsePrice, truncateText } from '../utils/parsing.js';

export type CategoryListType = 'bestsellers' | 'new-releases' | 'movers-shakers';

const PATH_BY_TYPE: Record<CategoryListType, string> = {
    bestsellers: 'gp/bestsellers',
    'new-releases': 'gp/new-releases',
    'movers-shakers': 'gp/movers-and-shakers',
};

/**
 * Build the category listing URL. `category` can be:
 *  - a full marketplace URL (used as-is, page number appended),
 *  - a node path like "fashion" or "sports-and-outdoors",
 *  - a node id (numeric).
 */
export function buildCategoryUrl(
    category: string,
    listType: CategoryListType,
    country: AmazonCountryCode,
    page: number,
): string {
    const marketplace = getMarketplace(country);
    const raw = category.trim();

    if (/^https?:\/\//i.test(raw)) {
        const url = new URL(raw);
        if (page > 1) url.searchParams.set('pg', String(page));
        return url.toString();
    }

    const path = raw.replace(/^\/+|\/+$/g, '');
    const base = `${PATH_BY_TYPE[listType]}/${path}`;
    const url = new URL(`https://${marketplace.domain}/${base}`);
    if (page > 1) url.searchParams.set('pg', String(page));
    return url.toString();
}

/**
 * Parse a best-sellers/new-releases/trending page. Items are rendered via
 * client-side recs JSON plus server-side faceouts; both are handled.
 */
export function parseCategoryPage(
    html: string,
    $: CheerioAPI,
    country: AmazonCountryCode,
    listType: CategoryListType,
    category: string,
    startPosition: number,
): ProductHit[] {
    const marketplace = getMarketplace(country);
    const results: ProductHit[] = [];
    const seen = new Set<string>();

    const push = (asin: string, title: string | null, priceText: string | null) => {
        const normalized = asin.trim().toUpperCase();
        if (!/^[A-Z0-9]{10}$/.test(normalized) || seen.has(normalized)) return;
        seen.add(normalized);
        results.push({
            asin: normalized,
            title,
            price: parsePrice(priceText),
            rating: null,
            reviewCount: null,
            url: `https://${marketplace.domain}/dp/${normalized}`,
            position: startPosition + results.length + 1,
            sourceMode: listType as SourceMode,
            category,
        });
    };

    // Server-rendered faceouts.
    $('.zg-grid-general-faceout, .p13n-sc-uncoverable-faceout, #gridItemRoot').each((_i, el) => {
        const node = $(el);
        const link = node.find('a[href*="/dp/"]').first().attr('href') ?? '';
        const asin = link.match(/\/dp\/([A-Z0-9]{10})/i)?.[1] ?? '';
        const title = truncateText(node.find('img').first().attr('alt'), 300);
        const price = node.find('.a-price:not(.a-text-price) span.a-offscreen').first().text() || null;
        if (asin) push(asin, title, price);
    });

    // Client-side JSON list embedded in the page.
    if (!results.length) {
        const recsMatch = html.match(/data-client-recs-list="([^"]+)"/);
        if (recsMatch) {
            try {
                const decoded = recsMatch[1]
                    .replace(/&quot;/g, '"')
                    .replace(/&#34;/g, '"')
                    .replace(/&amp;/g, '&');
                const items = JSON.parse(decoded) as Array<{ id?: string }>;
                for (const item of items) {
                    if (item.id) push(item.id, null, null);
                }
            } catch {
                /* fall through to scan */
            }
        }
    }

    if (!results.length) {
        for (const match of html.matchAll(/"id"\s*:\s*"([A-Z0-9]{10})"/gi)) {
            push(match[1], null, null);
        }
    }

    return results;
}

export function hasNextCategoryPage(html: string, currentPage: number): boolean {
    return new RegExp(`pg=${currentPage + 1}`).test(html) || /a href=[^>]*pg=(\d+)/i.test(html);
}
