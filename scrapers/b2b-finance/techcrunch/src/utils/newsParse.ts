import * as cheerio from 'cheerio';
import type { ArticleMeta } from './fundingParse.js';
import { cleanText } from './fundingParse.js';

export interface FeedItem {
    title: string;
    link: string;
    pubDate: string | null;
    description: string | null;
    categories: string[];
}

const MAX_BODY_CHARS = 30_000;

/** Parse an RSS/Atom feed into items. */
export function parseFeed(xml: string): FeedItem[] {
    const $ = cheerio.load(xml, { xmlMode: true });
    const items: FeedItem[] = [];
    $('item, entry').each((_, el) => {
        const $el = $(el);
        const title = $el.find('title').first().text().trim();
        const link =
            $el.find('link').first().attr('href')?.trim() ||
            $el.find('link').first().text().trim();
        if (!title || !link) return;
        const pubDate =
            $el.find('pubDate').first().text().trim() ||
            $el.find('published').first().text().trim() ||
            null;
        const description = $el.find('description').first().text().trim() || null;
        const categories = $el
            .find('category')
            .map((_, c) => $(c).text().trim())
            .get()
            .filter(Boolean);
        items.push({ title, link, pubDate, description, categories });
    });
    return items;
}

/** Extract a JSON-LD object (first match by type). */
function findJsonLd($: cheerio.CheerioAPI, type: string): Record<string, unknown> | null {
    let found: Record<string, unknown> | null = null;
    $('script[type="application/ld+json"]').each((_, el) => {
        if (found) return;
        try {
            const raw = $(el).contents().text().trim();
            if (!raw) return;
            const parsed = JSON.parse(raw) as Record<string, unknown> | Array<Record<string, unknown>>;
            const list = Array.isArray(parsed) ? parsed : [parsed];
            for (const item of list) {
                const t = String(item['@type'] ?? '');
                if (t === type || t.includes(type)) {
                    found = item;
                    return;
                }
            }
        } catch {
            // ignore malformed structured data
        }
    });
    return found;
}

/** Pull readable body text out of an article page. */
function extractBody($: cheerio.CheerioAPI): string {
    const selectors = ['.entry-content', 'article .content', 'article', '.article-content', 'main'];
    for (const sel of selectors) {
        const el = $(sel).first();
        if (!el.length) continue;
        el.find('script, style, noscript, figure, .ad, [class*="ad-"], [id*="ad-"], .social-share, .newsletter, .related').remove();
        const text = el.text().replace(/\s+/g, ' ').trim();
        if (text.length > 300) return text.slice(0, MAX_BODY_CHARS);
    }
    return '';
}

/** Extract article metadata from an HTML page (structured data first, meta fallbacks). */
export function extractArticleMeta(html: string, _url: string): ArticleMeta {
    const $ = cheerio.load(html);
    const ld = findJsonLd($, 'NewsArticle');
    let title = '';
    let description = '';
    let publishedAt: string | null = null;
    let author: string | null = null;

    if (ld) {
        title = String(ld['headline'] ?? ld['name'] ?? '').trim();
        description = String(ld['description'] ?? '').trim();
        const date = ld['datePublished'] ?? ld['dateModified'];
        publishedAt = date ? new Date(String(date)).toISOString() : null;
        const auth = ld['author'];
        if (auth) {
            if (Array.isArray(auth)) author = String((auth[0] as Record<string, unknown>)['name'] ?? '').trim() || null;
            else if (typeof auth === 'object') author = String((auth as Record<string, unknown>)['name'] ?? '').trim() || null;
            else author = String(auth).trim() || null;
        }
    }

    if (!title) title = cleanText($('meta[property="og:title"]').attr('content') || $('title').first().text());
    if (!description) description = cleanText($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content'));
    if (!publishedAt) {
        const m = $('meta[property="article:published_time"]').attr('content') || $('time').first().attr('datetime');
        if (m) {
            const d = new Date(m);
            if (!Number.isNaN(d.getTime())) publishedAt = d.toISOString();
        }
    }
    if (!author) {
        const a = $('meta[name="author"]').attr('content') || $('a[rel="author"]').first().text();
        author = cleanText(a) || null;
    }
    const category = cleanText($('meta[property="article:section"]').attr('content')) || null;
    const bodyText = extractBody($);
    return { title, description, publishedAt, author, category, bodyText };
}

/** Does the title look like a funding announcement? */
export function isFundingTitle(title: string): boolean {
    return /\b(raises?|secured?|closes?|lands?|picks? up|grabs?|scores?|banks?|bags?|nabs?|wins?|notches?|nets?)\b/i.test(title)
        && /\b(funding|round|million|billion|series|seed|invest|raise|valuation|backing|capital)\b/i.test(title);
}
