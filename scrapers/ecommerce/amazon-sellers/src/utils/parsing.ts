export function parsePrice(text: string | null | undefined): number | null {
    if (!text) return null;
    const cleaned = text.replace(/[^\d.,]/g, '');
    if (!cleaned) return null;
    // Handle "1.234,56" (EU) vs "1,234.56" (US)
    let normalized: string;
    if (/,\d{2}$/.test(cleaned) && !/\.\d{2}$/.test(cleaned)) {
        normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
        normalized = cleaned.replace(/,/g, '');
    }
    const value = parseFloat(normalized);
    if (!Number.isFinite(value) || value <= 0 || value > 10_000_000) return null;
    return Math.round(value * 100) / 100;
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

export function parseCount(text: string | null | undefined): number | null {
    return parseReviewCount(text);
}

export function truncateText(text: string | null | undefined, maxLength: number): string | null {
    if (!text) return null;
    const trimmed = text.replace(/\s+/g, ' ').trim();
    if (!trimmed) return null;
    return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
}

export function nowIso(): string {
    return new Date().toISOString();
}

export function isValidAsin(value: string): boolean {
    return /^[A-Z0-9]{10}$/.test(value.toUpperCase());
}

export function extractAsinFromUrl(url: string): string | null {
    const match = url.match(/\/(?:dp|gp\/product|gp\/aw\/d|product-reviews|gp\/offer-listing)\/([A-Z0-9]{10})/i);
    return match ? match[1].toUpperCase() : null;
}

export function extractSellerIdFromUrl(url: string): string | null {
    const match = url.match(/[?&]seller=([A-Z0-9]{8,20})/i) ?? url.match(/\/sp\/(?:~|seller=)?([A-Z0-9]{8,20})/i);
    return match ? match[1].toUpperCase() : null;
}

export function parseAsinList(input: string | string[] | undefined): string[] {
    if (!input) return [];
    const raw = Array.isArray(input) ? input.join(',') : input;
    if (!raw.trim()) return [];
    return [...new Set(raw.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9]{10}$/.test(s)))];
}

export function cleanText(text: string | null | undefined): string | null {
    if (!text) return null;
    const cleaned = text.replace(/\s+/g, ' ').trim();
    return cleaned || null;
}

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
