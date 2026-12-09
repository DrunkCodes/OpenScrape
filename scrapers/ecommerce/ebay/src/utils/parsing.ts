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

export function extractItemIdFromText(text: string): string | null {
    const match = text.match(/\b(\d{9,14})\b/);
    return match ? match[1] : null;
}

export function extractItemIdFromUrl(url: string): string | null {
    const match = url.match(/\/itm\/(?:[^/]+\/)?(\d{9,14})/i) ?? url.match(/[?&]item=(\d{9,14})/i);
    return match ? match[1] : null;
}

export function parseItemIdList(input: string | string[] | undefined): string[] {
    if (!input) return [];
    const raw = Array.isArray(input) ? input.join(',') : input;
    if (!raw.trim()) return [];
    return [...new Set(raw.split(/[,\s]+/).map((s) => s.trim()).filter((s) => /^\d{9,14}$/.test(s)))];
}

export function isValidItemId(value: string): boolean {
    return /^\d{9,14}$/.test(value.trim());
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

export function normalizeSellerUsername(username: string): string {
    return username.trim();
}

export function parseSellerUsernameList(input: string | string[] | undefined): string[] {
    if (!input) return [];
    const values = Array.isArray(input) ? input : input.split(/[,\s]+/);
    return [...new Set(values.map((s) => normalizeSellerUsername(s)).filter(Boolean))];
}

export function extractEpidFromUrl(url: string): string | null {
    const match = url.match(/\/p\/(\d+)/i) ?? url.match(/[?&]epid=(\d+)/i);
    return match ? match[1] : null;
}

export function parseEpidList(input: string | string[] | undefined): string[] {
    if (!input) return [];
    const values = Array.isArray(input) ? input : input.split(/[,\s]+/);
    return [...new Set(values.map((s) => s.trim()).filter((s) => /^\d+$/.test(s)))];
}

export interface JsonLdOffer {
    price?: string | number;
    lowPrice?: string | number;
    priceCurrency?: string;
    availability?: string;
    itemCondition?: string;
    seller?: { name?: string };
}

export interface JsonLdProduct {
    name?: string;
    description?: string;
    image?: string | string[];
    sku?: string;
    offers?: JsonLdOffer | JsonLdOffer[];
}

export function extractJsonLdProducts(html: string): JsonLdProduct[] {
    const products: JsonLdProduct[] = [];
    const scriptRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

    for (const match of html.matchAll(scriptRegex)) {
        const raw = match[1]?.trim();
        if (!raw) continue;

        try {
            const parsed: unknown = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                products.push(...(parsed as JsonLdProduct[]));
                continue;
            }
            if (parsed && typeof parsed === 'object') {
                const record = parsed as JsonLdProduct & { '@graph'?: JsonLdProduct[] };
                if (Array.isArray(record['@graph'])) {
                    products.push(...record['@graph']);
                } else {
                    products.push(record);
                }
            }
        } catch {
            // ignore malformed JSON-LD blocks
        }
    }

    return products;
}

export function availabilityToInStock(availability: string | undefined): boolean | null {
    if (!availability) return null;
    const lower = availability.toLowerCase();
    if (lower.includes('instock') || lower.includes('in stock')) return true;
    if (lower.includes('outofstock') || lower.includes('out of stock') || lower.includes('soldout')) return false;
    return null;
}
