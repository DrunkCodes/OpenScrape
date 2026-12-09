/**
 * Feed parsing for launch discovery.
 * Ported from the proven LeadzKit Product Hunt scraper (RSS parser),
 * hardened with defensive decoding and dedupe-friendly output.
 */

import * as cheerio from 'cheerio';

export interface FeedEntry {
    postId: string;
    productName: string;
    tagline: string;
    productUrl: string;
    outboundLinkUrl: string | null;
    authorName: string;
    publishedAt: string;
}

function decodeEntities(text: string): string {
    return text
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/g, "'")
        .trim();
}

/** Extract the launch ID from a feed id tag like "tag:www.producthunt.com,2005:Post/123". */
function extractPostId(rawId: string): string {
    const match = rawId.match(/Post\/(\d+)/);
    return match ? match[1] : rawId.replace(/^.*Post\//, '').trim();
}

/**
 * Parse a launch feed (Atom) into structured entries.
 * Each entry yields the post ID, product name, tagline, product page URL,
 * the outbound link hop used to reach the product website, author, and date.
 */
export function parseFeed(xml: string): FeedEntry[] {
    const $ = cheerio.load(xml, { xmlMode: true });
    const entries: FeedEntry[] = [];

    $('entry').each((_: number, el: any) => {
        const entry = $(el);

        const postId = extractPostId(entry.find('id').first().text().trim());
        const productName = decodeEntities(entry.find('title').first().text());
        const productUrl = entry.find('link[rel="alternate"]').attr('href') || '';
        const publishedAt = entry.find('published').first().text().trim();
        const authorName = decodeEntities(entry.find('author > name').first().text());

        // Tagline is the first descriptive paragraph; the outbound link is the
        // anchor labelled "Link" inside the content block.
        const contentHtml = entry.find('content').first().text();
        const content$ = cheerio.load(contentHtml);

        let tagline = '';
        content$('p').each((_: number, pEl: any) => {
            const text = decodeEntities(content$(pEl).text());
            if (text && !/^discussion$/i.test(text) && !/^link$/i.test(text)) {
                tagline = text;
                return false;
            }
            return true;
        });

        let outboundLinkUrl: string | null = null;
        content$('a').each((_: number, aEl: any) => {
            const href = content$(aEl).attr('href') || '';
            if (/\/r\/p\//.test(href)) {
                outboundLinkUrl = href.startsWith('http') ? href : `https://www.producthunt.com${href}`;
                return false;
            }
            return true;
        });

        if (productName && postId) {
            entries.push({
                postId,
                productName,
                tagline,
                productUrl: productUrl.startsWith('http')
                    ? productUrl
                    : `https://www.producthunt.com${productUrl}`,
                outboundLinkUrl,
                authorName,
                publishedAt,
            });
        }
    });

    return entries;
}
