import { resolveLocale } from '../config/locales.js';
import { parseBusinessDetailsHtml } from './businessDetails.js';
import {
    appendSearchPageToUrl,
    parseBusinessSearchResults,
    type ParsedSearchBusiness,
} from './businessSearch.js';
import { parseCategoryBrowseResults } from './categoryBrowse.js';
import { parseEventsFromHtml, type ParsedEventItem } from './events.js';
import type { ScrapeExtractType } from '../types.js';
import { nowIso } from '../utils/parsing.js';

export type YelpPageType =
    | 'search'
    | 'business'
    | 'reviews'
    | 'photos'
    | 'category'
    | 'events'
    | 'unknown';

function normalizeUrlParts(url: string): { pathname: string; search: string; hash: string } {
    try {
        const parsed = new URL(url);
        return {
            pathname: parsed.pathname.toLowerCase(),
            search: parsed.search.toLowerCase(),
            hash: parsed.hash.toLowerCase(),
        };
    } catch {
        return { pathname: '', search: '', hash: '' };
    }
}

/** Detect Yelp page type from URL path/query only. */
export function detectYelpPageTypeFromUrl(url: string): YelpPageType | null {
    const { pathname, search, hash } = normalizeUrlParts(url);

    if (pathname.includes('/events') || /\/events(?:\/|$)/.test(pathname)) {
        return 'events';
    }

    if (pathname.includes('/biz_photos/') || /\/biz\/[^/]+\/photos/.test(pathname)) {
        return 'photos';
    }

    if (pathname.includes('/c/') || pathname.startsWith('/c')) {
        return 'category';
    }

    if (
        pathname.includes('/search') ||
        search.includes('find_desc=') ||
        search.includes('find_loc=') ||
        search.includes('cflt=')
    ) {
        return 'search';
    }

    if (pathname.includes('/biz/')) {
        if (
            hash.includes('reviews') ||
            pathname.includes('/review') ||
            search.includes('hrid=') ||
            search.includes('reviewid=')
        ) {
            return 'reviews';
        }
        return 'business';
    }

    return null;
}

/** Detect Yelp page type from fetched HTML (used when URL is ambiguous). */
export function detectYelpPageTypeFromHtml(html: string, url: string): YelpPageType {
    const urlType = detectYelpPageTypeFromUrl(url);
    if (urlType && urlType !== 'unknown') {
        return urlType;
    }

    const lower = html.toLowerCase();

    if (
        lower.includes('biz_photos') ||
        lower.includes('getbizphotosmediagrid') ||
        /"selectedtab"\s*:\s*"(?:food|menu|inside|outside)"/i.test(html)
    ) {
        return 'photos';
    }

    if (
        lower.includes('getbusinessreviewfeed') ||
        lower.includes('review-list') ||
        lower.includes('reviewlist') ||
        /data-testid=["']review/i.test(html)
    ) {
        return 'reviews';
    }

    if (
        lower.includes('searchresultbusiness') ||
        lower.includes('data-testid="serp-ia-card"') ||
        lower.includes('class="search-result')
    ) {
        if (/\/c\//i.test(url) || lower.includes('"categorypage"')) {
            return 'category';
        }
        return 'search';
    }

    if (
        html.includes('name="yelp-biz-id"') ||
        lower.includes('biz-page-content') ||
        lower.includes('"@type":"localbusiness"') ||
        lower.includes('"@type":"restaurant"')
    ) {
        return 'business';
    }

    if (lower.includes('/events/') || lower.includes('"eventid"') || lower.includes('events-page')) {
        return 'events';
    }

    if (/\/c\//i.test(url)) {
        return 'category';
    }

    return 'unknown';
}

/** Detect page type from URL and optional HTML. */
export function detectYelpPageType(url: string, html?: string): YelpPageType {
    const fromUrl = detectYelpPageTypeFromUrl(url);
    if (fromUrl) return fromUrl;
    if (html) return detectYelpPageTypeFromHtml(html, url);
    return 'unknown';
}

/** Resolve final page type respecting manual scrapeExtractType override. */
export function resolveScrapePageType(
    url: string,
    extractType: ScrapeExtractType,
    html?: string,
): YelpPageType {
    if (extractType && extractType !== 'auto') {
        return extractType;
    }
    return detectYelpPageType(url, html);
}

/** Normalize a scrape URL to the canonical target for the resolved page type. */
export function normalizeScrapeTargetUrl(url: string, pageType: YelpPageType, locale?: string): string {
    const resolved = resolveLocale(locale);
    const trimmed = url.trim();

    try {
        const parsed = new URL(trimmed);

        if (pageType === 'photos') {
            if (parsed.pathname.includes('/biz_photos/')) {
                return parsed.toString();
            }
            const bizMatch = parsed.pathname.match(/\/biz\/([^/?#]+)/i);
            if (bizMatch?.[1]) {
                parsed.pathname = `/biz_photos/${bizMatch[1]}`;
                return parsed.toString();
            }
        }

        if (pageType === 'business' || pageType === 'reviews') {
            const photosMatch = parsed.pathname.match(/\/biz_photos\/([^/?#]+)/i);
            if (photosMatch?.[1]) {
                parsed.pathname = `/biz/${photosMatch[1]}`;
                parsed.search = '';
                parsed.hash = pageType === 'reviews' ? '#reviews' : '';
                return parsed.toString();
            }
            const bizMatch = parsed.pathname.match(/\/biz\/([^/?#]+)/i);
            if (bizMatch?.[1]) {
                parsed.pathname = `/biz/${bizMatch[1]}`;
                if (pageType === 'reviews' && !parsed.hash.includes('review')) {
                    parsed.hash = 'reviews';
                }
                return parsed.toString();
            }
        }

        if (!parsed.hostname) {
            return `${resolved.baseUrl}${parsed.pathname}${parsed.search}${parsed.hash}`;
        }

        return parsed.toString();
    } catch {
        return trimmed;
    }
}

/** Extract a human-readable category label from a Yelp category URL. */
export function extractCategoryNameFromUrl(url: string): string {
    try {
        const parts = new URL(url).pathname.split('/').filter(Boolean);
        const cIndex = parts.findIndex((part) => part.toLowerCase() === 'c');
        if (cIndex < 0) return 'Category';

        const slug = parts.slice(cIndex + 2).join('/') || parts[cIndex + 1] || 'category';
        return decodeURIComponent(slug)
            .replace(/[-_+]/g, ' ')
            .replace(/\b\w/g, (char) => char.toUpperCase());
    } catch {
        return 'Category';
    }
}

export type { ParsedEventItem };
export { parseEventsFromHtml };

/** Lightweight HTML parse routed by detected page type (used for category/events fallbacks). */
export function parseScrapeByUrl(
    url: string,
    html: string,
    pageType: YelpPageType,
): Record<string, unknown> | null {
    const locale = resolveLocale().code;
    const scrapedAt = nowIso();

    switch (pageType) {
        case 'search': {
            const items = parseBusinessSearchResults(html, url, { page: 1, startPosition: 0, locale });
            return { items, itemCount: items.length, scrapedAt };
        }
        case 'category': {
            const category = extractCategoryNameFromUrl(url);
            const categoryItems = parseCategoryBrowseResults(html, url);
            const items =
                categoryItems.length > 0
                    ? categoryItems
                    : parseBusinessSearchResults(html, url, { page: 1, startPosition: 0, locale });
            return { category, categoryUrl: url, items, itemCount: items.length, scrapedAt };
        }
        case 'business': {
            const profile = parseBusinessDetailsHtml(html, url);
            return profile ? { profile, scrapedAt } : null;
        }
        case 'events': {
            const items = parseEventsFromHtml(html, url);
            return { items, itemCount: items.length, scrapedAt };
        }
        case 'photos':
        case 'reviews':
            return { note: 'GraphQL-backed page; use feature dispatch for full payload', scrapedAt };
        default:
            return null;
    }
}

/** Paginate a list-style Yelp URL (search/category/events) by page number. */
export function appendListPageToUrl(url: string, page: number): string {
    if (page <= 1) return url;

    try {
        const parsed = new URL(url);
        if (parsed.pathname.includes('/events')) {
            parsed.searchParams.set('start', String((page - 1) * 10));
            return parsed.toString();
        }
    } catch {
        // fall through to search pagination helper
    }

    return appendSearchPageToUrl(url, page);
}

export type { ParsedSearchBusiness };
