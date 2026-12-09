/**
 * Local.com collection core — lightweight page extraction with session
 * reuse, cookie handling, and bounded retries. Never logs raw errors:
 * callers present sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { PageDetail, SearchHit, TopPick } from './mapping.js';
import { parseNumber, s } from './mapping.js';

const BASE = 'https://www.local.com';
const LOCAL_URL_RE = /local\.com/i;

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface LocalClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

function parseSetCookies(raw: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const cookie of raw) {
        const first = cookie.split(';')[0]?.trim() ?? '';
        const eq = first.indexOf('=');
        if (eq > 0) {
            out[first.slice(0, eq)] = first.slice(eq + 1);
        }
    }
    return out;
}

function cleanLocalUrl(href: string | undefined): string | null {
    if (!href) return null;
    const cut = href.split('#')[0];
    if (!cut) return null;
    if (cut.startsWith('http')) return LOCAL_URL_RE.test(cut) ? cut : null;
    if (cut.startsWith('/')) return `${BASE}${cut}`;
    return null;
}

/** e.g. payroll-software from /payroll-software/reviews/gusto or /seo-tools */
export function categoryFromUrl(url: string): string | null {
    try {
        const path = new URL(url).pathname.split('/').filter(Boolean);
        if (!path.length) return null;
        const first = path[0];
        if (first === 'reviews' || first === 'top-reads') return null;
        return first;
    } catch {
        return null;
    }
}

function pageTypeFromUrl(url: string): 'review' | 'guide' | 'category' | 'search' | 'unknown' {
    const lower = url.toLowerCase();
    if (lower.includes('?s=') || lower.includes('&s=') || lower.includes('/search')) return 'search';
    if (lower.includes('/reviews/')) return 'review';
    if (lower.includes('/top-reads/')) return 'guide';
    if (LOCAL_URL_RE.test(url)) return 'category';
    return 'unknown';
}

function productNameFromSlug(url: string): string | null {
    try {
        const path = new URL(url).pathname.split('/').filter(Boolean);
        const last = path[path.length - 1] ?? '';
        if (!last) return null;
        const words = last.replace(/[-_]+/g, ' ').trim();
        if (!words || words.length > 80) return null;
        return words.replace(/\b\w/g, (c) => c.toUpperCase());
    } catch {
        return null;
    }
}

function decodeEntities(text: string): string {
    return text
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#8217;|&rsquo;/g, "'")
        .replace(/&#8211;|&ndash;/g, '-')
        .replace(/&#8212;|&mdash;/g, '-');
}

export function parseSearchHits(html: string): SearchHit[] {
    const $ = cheerio.load(html);
    const hits: SearchHit[] = [];
    const seen = new Set<string>();

    const pushHit = (href: string | undefined, anchorText: string | null, fallbackTitle?: string | null) => {
        const url = cleanLocalUrl(href);
        if (!url || seen.has(url)) return;
        const text = decodeEntities(anchorText ?? '');
        const title = text && text.length > 3 ? text : fallbackTitle;
        if (!title) return;
        // Skip nav / chrome links
        if (/^(home|about|privacy|terms|contact|partner|research|expert|author)/i.test(title) && url === BASE + '/') return;
        const pageType = pageTypeFromUrl(url);
        if (pageType !== 'review' && pageType !== 'guide') return;
        seen.add(url);
        hits.push({
            title,
            page_url: url,
            page_type: pageType,
            category: categoryFromUrl(url),
            product_name: pageType === 'review' ? productNameFromSlug(url) : null,
            excerpt: null,
            image_url: null,
        });
    };

    // Article cards carry real titles
    $('.search-results-blog__item a, .ttr-card-blog a').each((_, a) => {
        const anchor = $(a);
        const card = anchor.closest('.ttr-card-blog, .search-results-blog__item');
        const cardTitle = s(card.find('h1, h2, h3, h4, .ttr-card-blog__title').first().text());
        pushHit(anchor.attr('href'), s(anchor.text()), cardTitle ? decodeEntities(cardTitle) : null);
    });

    // Product cards link out with generic labels — recover the name nearby
    $('.search-results-product__item a').each((_, a) => {
        const anchor = $(a);
        const card = anchor.closest('.search-results-product__item');
        const name = s(card.find('h1, h2, h3, h4').first().text())
            ?? s(card.find('img').first().attr('alt'));
        pushHit(anchor.attr('href'), s(anchor.text()), name ? decodeEntities(name) : productNameFromSlug(anchor.attr('href') ?? ''));
    });

    // Fallback: any review/guide anchor with meaningful text
    if (!hits.length) {
        $('a[href*="/reviews/"], a[href*="/top-reads/"]').each((_, a) => {
            const anchor = $(a);
            pushHit(anchor.attr('href'), s(anchor.text()));
        });
    }

    // Attach images + excerpts where the card offers them
    for (const hit of hits) {
        const anchor = $(`a[href="${hit.page_url}"]`).first();
        const card = anchor.closest('.ttr-card-blog, .search-results-blog__item, .search-results-product__item');
        if (card.length) {
            const img = card.find('img').first().attr('src');
            if (img && img.startsWith('http')) hit.image_url = img;
            const excerpt = s(card.find('p').first().text());
            if (excerpt && excerpt.length > 20) hit.excerpt = decodeEntities(excerpt).slice(0, 500);
        }
    }

    return hits;
}

export function parseTopPicks(html: string): TopPick[] {
    const $ = cheerio.load(html);
    const picks: TopPick[] = [];
    const seen = new Set<string>();

    $('.tpten-our-top-item').each((_, el) => {
        const root = $(el);
        const name = s(root.find('h3').first().text());
        if (!name || seen.has(name.toLowerCase())) return;
        seen.add(name.toLowerCase());

        const tagline = s(root.find('.tpten-our-top-item-content p').first().text());
        const scoreText = s(root.find('.tpten-overall-scrore text, .tpten-overall-score text, .rating text').first().text());
        const label = s(root.find('.rating-type-text').first().text());
        const vendor = root.find('a[itemprop="url"]').first().attr('href') ?? null;
        const image = root.find('img').first().attr('src') ?? null;

        picks.push({
            product_name: decodeEntities(name),
            tagline: tagline ? decodeEntities(tagline) : null,
            score: parseNumber(scoreText),
            score_label: label,
            vendor_url: vendor && vendor.startsWith('http') ? vendor : null,
            image_url: image && image.startsWith('http') ? image : null,
        });
    });

    return picks;
}

export function parseCategoryMeta(html: string, url: string): { title: string | null; excerpt: string | null } {
    const $ = cheerio.load(html);
    const clean = url.split('?')[0].split('#')[0];
    const title = s($('title').first().text())?.replace(/\s*-\s*Local\.com\s*$/i, '') ?? null;
    const excerpt = s($('meta[name="description"]').attr('content'))
        ?? s($('meta[property="og:description"]').attr('content'));
    void clean;
    return {
        title: title ? decodeEntities(title) : null,
        excerpt: excerpt ? decodeEntities(excerpt).slice(0, 1000) : null,
    };
}

export function parsePageDetail(html: string, url: string): PageDetail | null {
    const $ = cheerio.load(html);
    const clean = url.split('?')[0].split('#')[0];
    const pageType = pageTypeFromUrl(clean);

    const h1 = s($('h1').first().text());
    const ogTitle = s($('meta[property="og:title"]').attr('content'));
    const docTitle = s($('title').first().text())?.replace(/\s*-\s*Local\.com\s*$/i, '');
    const title = h1 ?? ogTitle ?? docTitle ?? null;

    const excerpt = s($('meta[name="description"]').attr('content'))
        ?? s($('meta[property="og:description"]').attr('content'));

    const sections = $('h2')
        .toArray()
        .map((h) => s($(h).text()))
        .filter((t): t is string => !!t && t.length > 1 && t.length < 160)
        .slice(0, 40);

    const published = s($('meta[property="article:published_time"]').attr('content'))
        ?? s($('meta[property="og:article:published_time"]').attr('content'));
    const modified = s($('meta[property="article:modified_time"]').attr('content'))
        ?? s($('meta[property="og:article:modified_time"]').attr('content'));

    const image = s($('meta[property="og:image"]').attr('content'));

    // First paragraphs of the article body as a compact snippet
    const bodyText = s($('article').first().text()) ?? s($('main').first().text()) ?? s($('body').text());
    const contentSnippet = bodyText ? decodeEntities(bodyText).slice(0, 2000) : null;

    const category = categoryFromUrl(clean);
    const productName = pageType === 'review' ? productNameFromSlug(clean) : null;

    if (!title && !excerpt) return null;

    return {
        page_url: clean,
        page_type: pageType === 'unknown' ? null : pageType,
        category,
        product_name: productName,
        title: title ? decodeEntities(title) : null,
        excerpt: excerpt ? decodeEntities(excerpt).slice(0, 1000) : null,
        sections: sections.map(decodeEntities),
        published_at: published,
        updated_at: modified,
        image_url: image && image.startsWith('http') ? image : null,
        content_snippet: contentSnippet,
    };
}

export class LocalClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;

    constructor(opts: LocalClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(referer?: string): Record<string, string> {
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': referer ? 'same-origin' : 'none',
            'Sec-Fetch-User': '?1',
        };
        if (referer) headers.Referer = referer;
        const cookieHeader = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
        if (cookieHeader) headers.Cookie = cookieHeader;
        return headers;
    }

    private async fetchHtml(url: string, referer?: string, timeoutMs = 30_000): Promise<string | null> {
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        const dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await undiciFetch(url, {
                    method: 'GET',
                    headers: this.buildHeaders(referer),
                    ...(dispatcher ? { dispatcher } : {}),
                    signal: controller.signal,
                } as never);
                const setCookies = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
                Object.assign(this.cookies, parseSetCookies(setCookies));
                if (res.status === 404) return null;
                if (res.status === 403 || res.status === 429) {
                    await new Promise((r) => setTimeout(r, 800 * attempt + Math.random() * 600));
                    continue;
                }
                if (!res.ok) {
                    await new Promise((r) => setTimeout(r, 500 * attempt));
                    continue;
                }
                const body = await res.text();
                if (!body || body.length < 2000) {
                    await new Promise((r) => setTimeout(r, 500 * attempt));
                    continue;
                }
                return body;
            } catch {
                await new Promise((r) => setTimeout(r, 500 * attempt));
            } finally {
                clearTimeout(timer);
            }
        }
        return null;
    }

    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        await this.fetchHtml(BASE, undefined, 20_000).catch(() => null);
        this.warmedUp = true;
        this.log('Catalog session ready');
    }

    async searchSite(keyword: string): Promise<SearchHit[]> {
        const url = `${BASE}/?s=${encodeURIComponent(keyword)}`;
        const html = await this.fetchHtml(url, BASE);
        if (!html) return [];
        return parseSearchHits(html);
    }

    async getCategoryTopPicks(url: string): Promise<{ picks: TopPick[]; meta: { title: string | null; excerpt: string | null } } | null> {
        const clean = url.split('#')[0];
        const html = await this.fetchHtml(clean, BASE);
        if (!html) return null;
        return { picks: parseTopPicks(html), meta: parseCategoryMeta(html, clean) };
    }

    async getPageDetail(url: string): Promise<PageDetail | null> {
        const clean = url.split('#')[0];
        const html = await this.fetchHtml(clean, BASE);
        if (!html) return null;
        return parsePageDetail(html, clean);
    }

    async fetchPageKind(url: string): Promise<{ kind: 'category' | 'review' | 'guide' | 'search' | 'unknown'; html: string | null }> {
        const html = await this.fetchHtml(url, BASE);
        if (!html) return { kind: 'unknown', html: null };
        const byUrl = pageTypeFromUrl(url.split('#')[0]);
        if (byUrl !== 'unknown') return { kind: byUrl, html };
        const $ = cheerio.load(html);
        if ($('.tpten-our-top-item').length > 0) return { kind: 'category', html };
        if ($('.search-results-blog__item, .search-results-product__item').length > 0) return { kind: 'search', html };
        if ($('article').length > 0) return { kind: 'guide', html };
        return { kind: 'unknown', html };
    }
}
