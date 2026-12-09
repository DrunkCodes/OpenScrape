const BASE_URL = 'https://remoteok.com';

export function getBaseUrl(): string {
    return BASE_URL;
}

export function normalizeRemoteOkUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/')) return `${BASE_URL}${trimmed}`;
    return `${BASE_URL}/${trimmed}`;
}

export function isRemoteOkUrl(raw: string): boolean {
    try {
        const url = new URL(normalizeRemoteOkUrl(raw));
        return /(^|\.)remoteok\.com$/i.test(url.hostname);
    } catch {
        return false;
    }
}

export function parseJobId(raw: string): string | null {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;

    try {
        const url = new URL(normalizeRemoteOkUrl(trimmed));
        const path = url.pathname;

        const lMatch = path.match(/\/l\/(\d+)/i);
        if (lMatch?.[1]) return lMatch[1];

        const jobMatch = path.match(/-(\d+)\/?$/);
        if (jobMatch?.[1]) return jobMatch[1];

        const idMatch = path.match(/\/(\d+)\/?$/);
        if (idMatch?.[1]) return idMatch[1];
    } catch {
        const tail = trimmed.match(/-(\d+)\/?$/);
        if (tail?.[1]) return tail[1];
    }

    return null;
}

export function buildJobUrl(slug: string | null | undefined, jobId: string): string {
    if (slug) return `${BASE_URL}/remote-jobs/${slug}`;
    return `${BASE_URL}/remote-jobs/${jobId}`;
}

export function buildCompanyUrl(company: string | null | undefined): string | null {
    if (!company?.trim()) return null;
    const slug = company
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug ? `${BASE_URL}/${slug}` : null;
}

export function buildApplyUrl(jobId: string): string {
    return `${BASE_URL}/l/${jobId}`;
}