/**
 * Topic keyword matching and snippet extraction.
 */

/** Returns every keyword (from the list) that appears in the text, case-insensitively. */
export function matchKeywords(text: string | null | undefined, keywords: string[]): string[] {
    if (!text || !keywords.length) return [];
    const haystack = text.toLowerCase();
    const hits: string[] = [];
    for (const keyword of keywords) {
        const needle = keyword.trim().toLowerCase();
        if (needle && haystack.includes(needle)) hits.push(keyword.trim());
    }
    return hits;
}

/** True when any of the keywords appears in the text (case-insensitive). */
export function containsAny(text: string | null | undefined, keywords: string[]): boolean {
    if (!text || !keywords.length) return false;
    const haystack = text.toLowerCase();
    return keywords.some((keyword) => {
        const needle = keyword.trim().toLowerCase();
        return needle.length > 0 && haystack.includes(needle);
    });
}

/**
 * Extracts a short readable snippet centred on the first intent match so users
 * can eyeball the lead without opening X.
 */
export function buildSnippet(text: string | null | undefined, focusIndex: number, radius = 120): string | null {
    if (!text) return null;
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return null;

    const center = focusIndex >= 0 && focusIndex < text.length ? focusIndex : 0;
    const start = Math.max(0, center - radius);
    const end = Math.min(clean.length, center + radius);
    let snippet = clean.slice(start, end).trim();
    if (start > 0) snippet = `…${snippet}`;
    if (end < clean.length) snippet = `${snippet}…`;
    return snippet;
}
