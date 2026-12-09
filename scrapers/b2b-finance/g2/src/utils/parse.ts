/**
 * Layered extraction: structured page data first, then any embedded page
 * state, then the document itself. Every helper is defensive — a malformed
 * payload yields an empty result, never an exception.
 */

import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

export function titleFromHtml(html: string): string | null {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const value = match?.[1]?.replace(/\s+/g, ' ').trim();
    return value ? value : null;
}

export function metaContent(html: string, key: string): string | null {
    const patterns = [
        new RegExp(`<meta[^>]+(?:property|name)="${key}"[^>]+content="([^"]*)"`, 'i'),
        new RegExp(`<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${key}"`, 'i'),
    ];
    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match?.[1]) return match[1].trim() || null;
    }
    return null;
}

/** Every structured-data block on the page, flattened across wrapper shapes. */
export function extractJsonLd(html: string): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    const $ = cheerio.load(html);
    $('script[type="application/ld+json"]').each((_i: number, el: AnyNode) => {
        const raw = $(el).html();
        if (!raw) return;
        try {
            const parsed = JSON.parse(raw) as unknown;
            for (const node of flattenJsonLd(parsed)) out.push(node);
        } catch {
            /* skip malformed block */
        }
    });
    return out;
}

function flattenJsonLd(value: unknown): Record<string, unknown>[] {
    if (Array.isArray(value)) {
        return value.flatMap((item) => flattenJsonLd(item));
    }
    if (!value || typeof value !== 'object') return [];
    const node = value as Record<string, unknown>;
    const graph = node['@graph'];
    const nodes = Array.isArray(graph) ? graph.flatMap((item) => flattenJsonLd(item)) : [];
    return [node, ...nodes];
}

/** Extract the largest embedded JSON object assigned to a `window.*` marker. */
export function extractEmbeddedState(html: string): Record<string, unknown> | null {
    const markers = [
        'window.__INITIAL_STATE__=',
        'window.__INITIAL_DATA__=',
        'window.__APP_STATE__=',
        '__NEXT_DATA__=',
        'self.__next_f.push(',
    ];
    for (const marker of markers) {
        const idx = html.indexOf(marker);
        if (idx < 0) continue;
        const start = idx + marker.length;
        const braceAt = html.indexOf('{', start);
        if (braceAt < 0) continue;
        const slice = sliceJsonObject(html, braceAt);
        if (slice) return slice;
    }
    return null;
}

/** String-aware brace matching so braces inside strings never break the slice. */
function sliceJsonObject(input: string, start: number): Record<string, unknown> | null {
    let depth = 0;
    let end = start;
    let inStr = false;
    let esc = false;

    for (let i = start; i < input.length; i++) {
        const ch = input[i];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                end = i + 1;
                break;
            }
        }
    }

    if (end <= start) return null;
    try {
        return JSON.parse(input.slice(start, end)) as Record<string, unknown>;
    } catch {
        return null;
    }
}

/* ── Shape heuristics ─────────────────────────────────────────────── */

function isProductLike(value: Record<string, unknown>): boolean {
    const name = value['name'] ?? value['product_name'] ?? value['title'];
    if (typeof name !== 'string' || !name.trim()) return false;
    return Boolean(value['slug'] ?? value['url'] ?? value['id'] ?? value['product_slug'] ?? value['product_id']);
}

function isReviewLike(value: Record<string, unknown>): boolean {
    const body = value['body'] ?? value['content'] ?? value['text'] ?? value['review_body'] ?? value['title'];
    if (typeof body !== 'string' || !body.trim()) return false;
    return Boolean(value['rating'] ?? value['stars'] ?? value['rating_value'] ?? value['review_rating']);
}

/** Walk any payload collecting objects that match a predicate. */
export function deepCollect(
    root: unknown,
    predicate: (value: Record<string, unknown>) => boolean,
    limit = 500,
): Record<string, unknown>[] {
    const found: Record<string, unknown>[] = [];
    const seen = new Set<unknown>();
    const stack: unknown[] = [root];

    while (stack.length && found.length < limit) {
        const current = stack.pop();
        if (!current || typeof current !== 'object') continue;
        if (seen.has(current)) continue;
        seen.add(current);

        if (Array.isArray(current)) {
            for (const item of current) stack.push(item);
            continue;
        }

        const node = current as Record<string, unknown>;
        if (predicate(node)) found.push(node);
        for (const value of Object.values(node)) {
            if (value && typeof value === 'object') stack.push(value);
        }
    }

    return found;
}

/* ── Document-level extraction ────────────────────────────────────── */

const PRODUCT_HREF = /\/products\/([A-Za-z0-9._-]+)(?:[/?#]|$)/i;

/** Products found by their links in the document (catalog / category / search pages). */
export function collectProductLinks(html: string): Record<string, unknown>[] {
    const $ = cheerio.load(html);
    const out: Record<string, unknown>[] = [];
    const seen = new Set<string>();

    $('a[href*="/products/"]').each((_i: number, el: AnyNode) => {
        const href = $(el).attr('href') ?? '';
        const match = href.match(PRODUCT_HREF);
        if (!match) return;
        const slug = match[1];
        if (!slug || seen.has(slug)) return;
        // Skip deep links such as /reviews, /pricing, /competitors — we want the product.
        const rest = href.slice(href.indexOf('/products/') + '/products/'.length + slug.length);
        if (rest && !/^[/?#]*$/.test(rest)) return;

        const name = $(el).text().replace(/\s+/g, ' ').trim();
        if (!name || name.length < 2) return;

        seen.add(slug);
        const nearby = `${$(el).parents().first().text()} ${$(el).text()}`.replace(/\s+/g, ' ');
        const ratingMatch = nearby.match(/(\d(?:\.\d+)?)\s*(?:out of 5|\/\s*5)/i) ?? nearby.match(/(\d\.\d)\s*(?:stars)?/i);
        const reviewMatch = nearby.match(/([\d,]+)\s*reviews?/i);

        out.push({
            slug,
            name,
            product_name: name,
            product_slug: slug,
            rating: ratingMatch?.[1] ?? null,
            review_count: reviewMatch?.[1] ?? null,
            url: `https://www.g2.com/products/${slug}`,
        });
    });

    return out;
}

/** A single product page's headline facts. */
export function extractProductDetail(html: string): Record<string, unknown> | null {
    const jsonLd = extractJsonLd(html);
    const product = jsonLd.find((node) => {
        const type = node['@type'];
        const types = Array.isArray(type) ? type : [type];
        return types.some((t) => typeof t === 'string' && t.toLowerCase() === 'product');
    });
    if (product) return product;

    const state = extractEmbeddedState(html);
    if (state) {
        const [found] = deepCollect(state, isProductLike, 1);
        if (found) return found;
    }

    const name = metaContent(html, 'og:title') ?? titleFromHtml(html);
    if (!name) return null;
    return {
        name,
        description: metaContent(html, 'og:description') ?? metaContent(html, 'description'),
        image: metaContent(html, 'og:image'),
        url: metaContent(html, 'og:url'),
    };
}

/** Structured-data products (single Product / ItemList) when the page publishes them. */
export function collectStructuredProducts(html: string): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const node of extractJsonLd(html)) {
        const type = node['@type'];
        const types = (Array.isArray(type) ? type : [type]).map((t) => String(t ?? '').toLowerCase());

        if (types.includes('product')) out.push(node);

        if (types.includes('itemlist')) {
            const items = node['itemListElement'];
            if (Array.isArray(items)) {
                for (const item of items) {
                    if (!item || typeof item !== 'object') continue;
                    const rec = item as Record<string, unknown>;
                    const inner = (rec['item'] ?? rec) as Record<string, unknown>;
                    if (inner && typeof inner === 'object') out.push(inner);
                }
            }
        }
    }
    return out;
}

/** Reviews from structured data and any embedded page state. */
export function collectStructuredReviews(html: string): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];

    for (const node of extractJsonLd(html)) {
        const type = node['@type'];
        const types = (Array.isArray(type) ? type : [type]).map((t) => String(t ?? '').toLowerCase());
        if (types.includes('review')) out.push(node);
    }

    if (!out.length) {
        const state = extractEmbeddedState(html);
        if (state) out.push(...deepCollect(state, isReviewLike, 200));
    }

    return out;
}


