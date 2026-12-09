export function nowISO(): string {
    return new Date().toISOString();
}

export function toISO(epochMs: number | null | undefined): string | null {
    if (epochMs === null || epochMs === undefined) return null;
    const n = Number(epochMs);
    if (!Number.isFinite(n) || n <= 0) return null;
    return new Date(n).toISOString();
}

const HTML_ENTITIES: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&#x27;': "'",
    '&nbsp;': ' ',
};

export function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, (m) => HTML_ENTITIES[m] ?? m)
        .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

export function cleanText(text: string | null | undefined): string | null {
    if (!text) return null;
    const cleaned = decodeHtmlEntities(text).replace(/\s+/g, ' ').trim();
    return cleaned || null;
}

export function stripHtml(html: string | null | undefined): string | null {
    if (!html) return null;
    return cleanText(html.replace(/<[^>]+>/g, ' '));
}

export function toNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}