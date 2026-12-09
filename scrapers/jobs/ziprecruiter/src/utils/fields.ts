export function nowISO(): string {
    return new Date().toISOString();
}

export function toISOFromString(value: string | null | undefined): string | null {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const normalized = trimmed.endsWith('Z') ? trimmed : `${trimmed.replace(/\+00:00$/, '')}Z`;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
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

export function formatSalaryRange(
    min: number | null,
    max: number | null,
    currency: string | null,
    period: string | null,
): string | null {
    if (min === null && max === null) return null;
    const cur = currency ?? 'USD';
    const unit = period ? `/${period}` : '';
    if (min !== null && max !== null) return `${cur} ${min.toLocaleString('en-US')}-${max.toLocaleString('en-US')}${unit}`;
    if (min !== null) return `${cur} ${min.toLocaleString('en-US')}+${unit}`;
    return `Up to ${cur} ${max!.toLocaleString('en-US')}${unit}`;
}