/**
 * Payload readers.
 *
 * Reads the structured payload a document ships with and offers defensive,
 * shape-agnostic helpers for walking it. Everything returns null / empty rather
 * than throwing, so a layout change degrades to "no data" instead of a crash.
 */

const PAYLOAD_ATTRIBUTE_PATTERN = /data-deferred-state[^>]*>([^<]+)/;
const INJECTOR_SCRIPT_PATTERN = /<script[^>]*id="data-injector-instances"[^>]*>([\s\S]*?)<\/script>/;
const JSON_SCRIPT_PATTERN = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g;
const TITLE_PATTERN = /<title[^>]*>([\s\S]*?)<\/title>/i;

const MIN_JSON_BLOCK_LENGTH = 1_000;

function safeParse(text: string): unknown | null {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/** Parse the structured payload embedded in a document body. */
export function readPagePayload(body: string): unknown | null {
    const attribute = body.match(PAYLOAD_ATTRIBUTE_PATTERN);
    if (attribute) {
        const parsed = safeParse(attribute[1]);
        if (parsed) return parsed;
    }

    const injector = body.match(INJECTOR_SCRIPT_PATTERN);
    if (injector) {
        const parsed = safeParse(injector[1]);
        if (parsed) return parsed;
    }

    // Fall back to the largest application/json block that looks like app state.
    let best: { value: unknown; size: number } | null = null;
    for (const block of body.matchAll(JSON_SCRIPT_PATTERN)) {
        const text = block[1];
        if (text.length < MIN_JSON_BLOCK_LENGTH || !text.includes('__typename')) continue;
        const parsed = safeParse(text);
        if (parsed && (!best || text.length > best.size)) best = { value: parsed, size: text.length };
    }

    return best?.value ?? null;
}

function decodeEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Read the document's human title — a last-resort fallback only. */
export function readDocumentTitle(body: string): string | null {
    const match = body.match(TITLE_PATTERN);
    if (!match) return null;
    const title = decodeEntities(match[1]).replace(/\s*[-|·]\s*Airbnb.*$/i, '').trim();
    return title.length > 1 ? title : null;
}

/** Walk every object node in the payload. */
export function walkPayload(
    node: unknown,
    visit: (record: Record<string, unknown>) => void,
    depth = 0,
): void {
    if (depth > 22 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const entry of node) walkPayload(entry, visit, depth + 1);
        return;
    }
    const record = node as Record<string, unknown>;
    visit(record);
    for (const value of Object.values(record)) walkPayload(value, visit, depth + 1);
}

/** First object carrying the given type marker. */
export function findByType(payload: unknown, typename: string): Record<string, unknown> | null {
    let found: Record<string, unknown> | null = null;
    walkPayload(payload, (record) => {
        if (found) return;
        if (record.__typename === typename) found = record;
    });
    return found;
}

/** Read a nested value by key path, e.g. ["data", "node", "title"]. */
export function getPath(source: unknown, path: string[]): unknown {
    let current: unknown = source;
    for (const key of path) {
        if (!current || typeof current !== 'object') return undefined;
        current = (current as Record<string, unknown>)[key];
    }
    return current;
}

/** First string value stored under one of the given keys. */
export function findFirstString(value: unknown, keys: string[], minLength = 20): string | null {
    let found: string | null = null;
    walkPayload(value, (record) => {
        if (found) return;
        for (const key of keys) {
            const raw = record[key];
            if (typeof raw === 'string' && raw.trim().length >= minLength) {
                found = raw;
                return;
            }
        }
    });
    return found;
}

/** Decode an identifier that ships base64-encoded, e.g. "DemandStayListing:39389030". */
export function decodeListingId(encoded: string | undefined | null): string | null {
    if (!encoded) return null;
    try {
        const decoded = Buffer.from(String(encoded), 'base64').toString('utf8');
        const match = decoded.match(/:(\d+)$/);
        if (match) return match[1];
    } catch {
        /* not base64 — fall through */
    }
    const digits = String(encoded).replace(/\D/g, '');
    return digits.length >= 5 ? digits : null;
}
