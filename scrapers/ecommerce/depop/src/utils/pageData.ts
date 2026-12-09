/**
 * Helpers for reading the structured catalog data that public pages embed
 * for their own rendering. Everything here is pure string/JSON work — no
 * network access, no logging.
 */

const BACKSLASH = String.fromCharCode(92);
const QUOTE = '"';

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Turn string-escaped embedded JSON into plain JSON text. */
export function unescapeEmbedded(html: string): string {
    return html.split(BACKSLASH + QUOTE).join(QUOTE);
}

/** Slice the balanced JSON value starting at `from` (object or array). */
export function sliceBalancedJson(text: string, from: number): string | null {
    const openCh = text[from];
    if (openCh !== '[' && openCh !== '{') return null;
    const closeCh = openCh === '[' ? ']' : '}';

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = from; i < text.length; i += 1) {
        const ch = text[i];

        if (inString) {
            if (escaped) escaped = false;
            else if (ch === BACKSLASH) escaped = true;
            else if (ch === QUOTE) inString = false;
            continue;
        }

        if (ch === QUOTE) {
            inString = true;
            continue;
        }

        if (ch === openCh) depth += 1;
        else if (ch === closeCh) {
            depth -= 1;
            if (depth === 0) return text.slice(from, i + 1);
        }
    }

    return null;
}

/** Parse the first JSON value that follows a marker such as `"objects":`. */
export function parseValueAfter(text: string, markerIndex: number): unknown {
    if (markerIndex < 0) return null;

    const arrayStart = text.indexOf('[', markerIndex);
    const objectStart = text.indexOf('{', markerIndex);
    let from: number;
    if (arrayStart < 0) from = objectStart;
    else if (objectStart < 0) from = arrayStart;
    else from = Math.min(arrayStart, objectStart);

    if (from < 0) return null;
    const raw = sliceBalancedJson(text, from);
    if (!raw) return null;

    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

export interface CatalogPagePayload {
    objects: Record<string, unknown>[];
    hasMore: boolean;
    cursor: string | null;
    totalCount: number | null;
}

/** Read the product list plus paging info from a catalog page. */
function parseProductList(text: string, anchor: number): Record<string, unknown>[] {
    const parsed = parseValueAfter(text, anchor);
    if (Array.isArray(parsed)) return parsed.filter(isRecord);

    // Very large lists can be truncated or contain one malformed entry;
    // salvage every complete item instead of losing the whole page.
    const start = text.indexOf('[', anchor);
    if (start < 0) return [];

    const window = text.slice(start, start + 800_000);
    const objects: Record<string, unknown>[] = [];
    let index = window.indexOf('{');

    while (index >= 0 && objects.length < 100) {
        const raw = sliceBalancedJson(window, index);
        if (!raw) break;

        try {
            const value: unknown = JSON.parse(raw);
            if (isRecord(value)) objects.push(value);
        } catch {
            /* skip malformed item */
        }

        index = window.indexOf('{', index + raw.length);
    }

    return objects;
}

function readPaging(text: string, anchor: number): Pick<CatalogPagePayload, 'hasMore' | 'cursor' | 'totalCount'> {
    // Paging info sits immediately before the product list.
    const windowStart = Math.max(0, anchor - 8_000);
    const nearby = text.slice(windowStart, anchor + 200);

    let hasMore = false;
    let cursor: string | null = null;
    const pageInfoIndex = nearby.lastIndexOf('"page_info":');
    if (pageInfoIndex >= 0) {
        const info = parseValueAfter(nearby, pageInfoIndex);
        if (isRecord(info)) {
            hasMore = info.has_more === true;
            cursor = typeof info.last === 'string' ? info.last : null;
        }
    }

    let totalCount: number | null = null;
    const totalIndex = nearby.lastIndexOf('"total_count":');
    if (totalIndex >= 0) {
        const match = nearby.slice(totalIndex).match(/^"total_count":\s*(\d+)/);
        if (match) totalCount = Number(match[1]);
    }

    return { hasMore, cursor, totalCount };
}

/**
 * Read the product list plus paging info from a catalog page.
 * A page can carry several lists (products, related lists, empty placeholders),
 * so every candidate is inspected and the first real product list wins.
 */
export function extractCatalogPage(text: string): CatalogPagePayload | null {
    let anchor = text.indexOf('"objects":');
    let guard = 0;

    while (anchor >= 0 && guard < 25) {
        guard += 1;

        const objects = parseProductList(text, anchor);
        const first = objects[0];
        const looksLikeProducts = Boolean(first) && 'slug' in first && ('pictures' in first || 'description' in first);

        if (looksLikeProducts) {
            return { objects, ...readPaging(text, anchor) };
        }

        anchor = text.indexOf('"objects":', anchor + 10);
    }

    return null;
}

/**
 * Find the balanced JSON object that contains `needle` and satisfies `predicate`.
 * Walks outward from the needle so both leaf and enclosing payloads are found.
 */
export function findEmbeddedObject(
    text: string,
    needle: string,
    predicate: (value: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
    let index = text.indexOf(needle);
    let outerGuard = 0;

    while (index >= 0 && outerGuard < 200) {
        outerGuard += 1;

        let from = index;
        for (let attempt = 0; attempt < 80; attempt += 1) {
            const open = text.lastIndexOf('{', from - 1);
            if (open < 0) break;

            const raw = sliceBalancedJson(text, open);
            if (raw) {
                try {
                    const parsed: unknown = JSON.parse(raw);
                    if (isRecord(parsed) && predicate(parsed)) return parsed;
                } catch {
                    /* keep walking outward */
                }
            }

            from = open;
        }

        index = text.indexOf(needle, index + needle.length);
    }

    return null;
}

/** Read every JSON-LD block on a page. */
export function extractJsonLd(text: string): Record<string, unknown>[] {
    const blocks: Record<string, unknown>[] = [];
    const pattern = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;

    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        const raw = match[1]?.trim();
        if (!raw) continue;

        try {
            const parsed: unknown = JSON.parse(raw);
            if (Array.isArray(parsed)) blocks.push(...parsed.filter(isRecord));
            else if (isRecord(parsed)) blocks.push(parsed);
        } catch {
            /* ignore malformed blocks */
        }
    }

    return blocks;
}
