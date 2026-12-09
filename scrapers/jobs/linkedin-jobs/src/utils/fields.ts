export function nowISO(): string {
    return new Date().toISOString();
}

export function toISO(epochMs: number | null | undefined): string | null {
    if (!epochMs && epochMs !== 0) return null;
    const n = Number(epochMs);
    if (!Number.isFinite(n) || n <= 0) return null;
    return new Date(n).toISOString();
}

/** Extract the vanity/public identifier from a LinkedIn profile URL or bare handle. */
export function parseProfileHandle(input: string): string | null {
    const trimmed = input.trim();
    if (!trimmed) return null;
    const urlMatch = /linkedin\.com\/in\/([^/?#]+)/i.exec(trimmed);
    if (urlMatch) return decodeURIComponent(urlMatch[1]);
    if (/^https?:\/\//i.test(trimmed)) return null;
    return trimmed.replace(/^@/, '');
}

/** Extract company universalName from a LinkedIn company URL or bare name. */
export function parseCompanyHandle(input: string): string | null {
    const trimmed = input.trim();
    if (!trimmed) return null;
    const urlMatch = /linkedin\.com\/company\/([^/?#]+)/i.exec(trimmed);
    if (urlMatch) return decodeURIComponent(urlMatch[1]);
    if (/^https?:\/\//i.test(trimmed)) return null;
    return trimmed;
}

/** Extract a numeric activity/post URN from a LinkedIn post URL. */
export function parsePostUrn(input: string): string | null {
    const trimmed = input.trim();
    const m =
        /urn:li:(?:activity|share|ugcPost):(\d+)/i.exec(trimmed) ||
        /(?:activity|ugcPost)[-:](\d{15,25})/i.exec(trimmed) ||
        /(\d{18,25})/.exec(trimmed);
    return m ? m[1] : null;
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

export function toInt(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(String(value).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? Math.round(n) : null;
}

export function isLinkedInUrl(url: string): boolean {
    return /^https?:\/\/([\w-]+\.)?linkedin\.com\//i.test(url.trim());
}
