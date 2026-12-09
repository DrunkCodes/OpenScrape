export function parsePrice(text: string | null | undefined): number | null {
    if (!text) return null;
    const cleaned = text.replace(/[^\d.,]/g, '').replace(/,/g, '');
    const value = parseFloat(cleaned);
    if (!Number.isFinite(value) || value <= 0 || value > 1_000_000) return null;
    return value;
}

export function parseRating(text: string | null | undefined): number | null {
    if (!text) return null;
    const match = text.match(/([\d.,]+)/);
    if (!match) return null;
    const value = parseFloat(match[1].replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0 || value > 5) return null;
    return Math.round(value * 100) / 100;
}

export function parseReviewCount(text: string | null | undefined): number | null {
    if (!text) return null;
    const match = text.replace(/,/g, '').match(/(\d+)/);
    if (!match) return null;
    const value = parseInt(match[1], 10);
    return Number.isFinite(value) ? value : null;
}

export function truncateText(text: string | null | undefined, maxLength: number): string | null {
    if (!text) return null;
    const trimmed = text.replace(/\s+/g, ' ').trim();
    if (!trimmed) return null;
    return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
}

export function calcDiscountPercent(current: number, original: number): number | null {
    if (original <= 0 || current >= original) return null;
    return Math.round(((original - current) / original) * 10000) / 100;
}

export function getMetaContent(html: string, property: string): string | null {
    const ogRegex = new RegExp(
        `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']`,
        'i',
    );
    const ogMatch = html.match(ogRegex);
    if (ogMatch) return ogMatch[1];

    const reverseRegex = new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`,
        'i',
    );
    const reverseMatch = html.match(reverseRegex);
    return reverseMatch?.[1] ?? null;
}

export function extractAsinFromText(text: string): string | null {
    const match = text.match(/\b([A-Z0-9]{10})\b/i);
    return match ? match[1].toUpperCase() : null;
}

export function extractAsinFromUrl(url: string): string | null {
    const match = url.match(/\/(?:dp|gp\/product|gp\/aw\/d|product-reviews|gp\/offer-listing)\/([A-Z0-9]{10})/i);
    return match ? match[1].toUpperCase() : null;
}

export function parseAsinList(input: string | string[] | undefined): string[] {
    if (!input) return [];
    const raw = Array.isArray(input) ? input.join(',') : input;
    if (!raw.trim()) return [];
    return [...new Set(raw.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9]{10}$/.test(s)))];
}

export function isValidAsin(value: string): boolean {
    return /^[A-Z0-9]{10}$/.test(value.toUpperCase());
}

// Walmart item ID helpers (numeric 6-14 digits typical)
export function parseItemIdList(input: string | string[] | undefined): string[] {
    if (!input) return [];
    const raw = Array.isArray(input) ? input.join(',') : input;
    if (!raw.trim()) return [];
    return [...new Set(
        raw
            .split(/[,\s]+/)
            .map((s) => s.trim())
            .filter((s) => /^\d{6,14}$/.test(s))
    )];
}

export function extractItemIdFromUrl(url: string): string | null {
    const m = url.match(/\/ip\/(?:[^/]+\/)?(\d{6,})(?:\?|$|\/)/) || url.match(/\/(\d{6,})(?:\?|$|\/)/);
    return m ? m[1] : null;
}

export function isValidItemId(value: string): boolean {
    return /^\d{6,14}$/.test(String(value).trim());
}

export function pickText(
    $: (selector: string) => { text(): string; attr(name: string): string | undefined; first(): ReturnType<typeof $>; length: number },
    selectors: string[],
): string | null {
    for (const selector of selectors) {
        const text = $(selector).first().text().replace(/\s+/g, ' ').trim();
        if (text) return text;
    }
    return null;
}

export function nowIso(): string {
    return new Date().toISOString();
}

export function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
}
