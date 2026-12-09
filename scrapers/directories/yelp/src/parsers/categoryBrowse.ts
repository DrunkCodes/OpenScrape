import { load } from 'cheerio';
import { resolveLocale } from '../config/locales.js';
import {
    appendSearchPageToUrl,
    extractContactFromBizHtml,
    hasNextSearchPage,
    parseBusinessSearchResults,
    type ParsedSearchBusiness,
} from './businessSearch.js';
import { decodeHtmlEntities } from '../utils/parsing.js';

export type { ParsedSearchBusiness };
export { appendSearchPageToUrl, extractContactFromBizHtml, hasNextSearchPage };

interface CategoryParseOptions {
    page?: number;
    startPosition?: number;
    locale?: string;
}

function slugToDisplayName(slug: string): string {
    return decodeHtmlEntities(slug.replace(/-/g, ' ').trim());
}

/** Extract a human-readable category label from a Yelp /c/ URL. */
export function parseCategoryNameFromUrl(url: string): string | null {
    try {
        const parsed = new URL(url);
        const segments = parsed.pathname.split('/').filter(Boolean);
        const categoryIndex = segments.indexOf('c');
        if (categoryIndex < 0 || categoryIndex >= segments.length - 1) return null;

        const slug = segments[segments.length - 1] ?? '';
        if (!slug || slug === 'c') return null;
        return slugToDisplayName(slug);
    } catch {
        return null;
    }
}

/** Best-effort category title from category browse HTML. */
export function parseCategoryNameFromHtml(html: string, fallbackUrl: string): string {
    const fromUrl = parseCategoryNameFromUrl(fallbackUrl);
    if (fromUrl) return fromUrl;

    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch?.[1]) {
        const title = decodeHtmlEntities(titleMatch[1].replace(/\s*-\s*Yelp.*$/i, '').trim());
        if (title) return title;
    }

    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match?.[1]) {
        const h1 = decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
        if (h1) return h1;
    }

    return fallbackUrl;
}

/** Parse direct child subcategory links from a category browse page. */
export function parseSubcategoryUrls(html: string, parentUrl: string, locale?: string): string[] {
    const baseUrl = resolveLocale(locale).baseUrl;
    let parentPath: string;
    try {
        parentPath = new URL(parentUrl).pathname.replace(/\/$/, '');
    } catch {
        return [];
    }

    const $ = load(html);
    const links = new Set<string>();

    $('a[href*="/c/"]').each((_i, el) => {
        const href = ($(el).attr('href') ?? '').trim();
        if (!href || href.includes('/adredir')) return;

        let fullUrl: string;
        try {
            fullUrl = new URL(href, baseUrl).toString();
        } catch {
            return;
        }

        const childPath = new URL(fullUrl).pathname.replace(/\/$/, '');
        if (childPath === parentPath) return;
        if (!childPath.startsWith(`${parentPath}/`)) return;

        const remainder = childPath.slice(parentPath.length + 1);
        if (!remainder || remainder.includes('/')) return;

        links.add(fullUrl.split('?')[0] ?? fullUrl);
    });

    return [...links];
}

/** Parse Yelp category listing HTML into partial business profiles (search-like SERP). */
export function parseCategoryBrowseResults(
    html: string,
    categoryUrl: string,
    options: CategoryParseOptions = {},
): ParsedSearchBusiness[] {
    const categoryLabel = parseCategoryNameFromUrl(categoryUrl) ?? categoryUrl;
    return parseBusinessSearchResults(html, categoryLabel, options);
}
