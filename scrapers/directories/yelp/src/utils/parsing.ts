export function parseRating(text: string | null | undefined): number | null {
    if (!text) return null;
    const match = text.match(/([\d.,]+)/);
    if (!match) return null;
    const value = parseFloat(match[1].replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0 || value > 5) return null;
    return Math.round(value * 100) / 100;
}

export function parsePhone(text: string | null | undefined): string | null {
    if (!text) return null;
    const trimmed = text.replace(/\s+/g, ' ').trim();
    if (!trimmed) return null;

    const match = trimmed.match(/(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}/);
    if (!match) return null;

    const digits = match[0].replace(/\D/g, '');
    const local = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (local.length !== 10) return match[0].trim();

    const area = local.slice(0, 3);
    const exchange = local.slice(3, 6);
    if (area[0] < '2' || exchange[0] < '2') {
        return null;
    }

    return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
}

export function normalizePhoneE164(phone: string | null | undefined, defaultCountry = 'US'): string | null {
    if (!phone) return null;
    const digits = phone.replace(/\D/g, '');
    if (!digits) return null;

    if (digits.length === 10 && defaultCountry === 'US') {
        return `+1${digits}`;
    }
    if (digits.length === 11 && digits.startsWith('1')) {
        return `+${digits}`;
    }
    if (phone.trim().startsWith('+') && digits.length >= 10) {
        return `+${digits}`;
    }

    return null;
}

export function parseEncBizId(html: string): string | null {
    const metaMatch = html.match(
        /<meta[^>]+name=["']yelp-biz-id["'][^>]+content=["']([^"']+)["']/i,
    );
    if (metaMatch?.[1]) return metaMatch[1].trim();

    const reverseMeta = html.match(
        /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']yelp-biz-id["']/i,
    );
    if (reverseMeta?.[1]) return reverseMeta[1].trim();

    const scriptMatch = html.match(/"encid"\s*:\s*"([^"]+)"/i);
    if (scriptMatch?.[1]) return scriptMatch[1].trim();

    const encBizMatch = html.match(/"encBizId"\s*:\s*"([^"]+)"/i);
    if (encBizMatch?.[1]) return encBizMatch[1].trim();

    return null;
}

/** Resolve encBizId for a specific biz alias from search or biz page HTML. */
export function parseEncBizIdForAlias(html: string, alias: string): string | null {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
        new RegExp(`"alias"\\s*:\\s*"${escaped}"[\\s\\S]{0,800}?"encid"\\s*:\\s*"([^"]+)"`, 'i'),
        new RegExp(`"encid"\\s*:\\s*"([^"]+)"[\\s\\S]{0,800}?"alias"\\s*:\\s*"${escaped}"`, 'i'),
        new RegExp(`"alias"\\s*:\\s*"${escaped}"[\\s\\S]{0,800}?"encBizId"\\s*:\\s*"([^"]+)"`, 'i'),
        new RegExp(`/biz/${escaped}[\\s\\S]{0,400}?"encid"\\s*:\\s*"([^"]+)"`, 'i'),
    ];

    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match?.[1]) return match[1].trim();
    }

    return null;
}

export function parseBizIdFromUrl(url: string): string | null {
    try {
        const parsed = new URL(url);
        const match = parsed.pathname.match(/\/biz\/([^/?#]+)/i);
        if (!match?.[1]) return null;
        return decodeURIComponent(match[1]).trim() || null;
    } catch {
        const fallback = url.match(/\/biz\/([^/?#]+)/i);
        return fallback?.[1] ? decodeURIComponent(fallback[1]).trim() : null;
    }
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
