/** Shared record-mapping helpers: text cleanup, timestamps, dedupe. */

export function nowIso(): string {
    return new Date().toISOString();
}

/** Collapse whitespace and decode common HTML entities. */
export function cleanText(value: string | undefined | null): string {
    return String(value || '')
        .replace(/\s+/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&apos;/g, "'")
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
}

/** De-duplicated, non-empty string list preserving first-seen order. */
export function uniqueStrings(values: Array<string | undefined | null>): string[] {
    const out: string[] = [];
    for (const v of values) {
        const text = cleanText(v);
        if (text && !out.includes(text)) out.push(text);
    }
    return out;
}
