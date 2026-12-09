const BASE_URL = 'https://www.reed.co.uk';
const RESOURCES_URL = 'https://resources.reed.co.uk';

export function getBaseUrl(): string {
    return BASE_URL;
}

export function getResourcesUrl(): string {
    return RESOURCES_URL;
}

export function slugify(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export function keywordPathSegment(keywords: string): string {
    const slug = slugify(keywords);
    return slug ? `${slug}-jobs` : 'jobs';
}

export function normalizeReedUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/')) return `${BASE_URL}${trimmed}`;
    return `${BASE_URL}/${trimmed}`;
}

export function isReedUrl(raw: string): boolean {
    try {
        const url = new URL(normalizeReedUrl(raw));
        return /(^|\.)reed\.co\.uk$/i.test(url.hostname);
    } catch {
        return false;
    }
}

export function parseJobId(raw: string): string | null {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;

    try {
        const url = new URL(normalizeReedUrl(trimmed));
        const match = url.pathname.match(/\/jobs\/[^/]+\/(\d+)\/?$/i);
        if (match?.[1]) return match[1];
    } catch {
        const tail = trimmed.match(/\/(\d+)\/?$/);
        if (tail?.[1]) return tail[1];
    }

    return null;
}

export function buildJobUrl(pathOrId: string, titleSlug?: string | null): string {
    if (pathOrId.startsWith('http')) return pathOrId;
    if (pathOrId.startsWith('/jobs/')) return `${BASE_URL}${pathOrId}`;
    if (titleSlug) return `${BASE_URL}/jobs/${slugify(titleSlug)}/${pathOrId}`;
    return `${BASE_URL}/jobs/job/${pathOrId}`;
}

export function buildCompanyUrl(profileUrl: string | null | undefined): string | null {
    if (!profileUrl?.trim()) return null;
    const trimmed = profileUrl.trim();
    if (trimmed.startsWith('http')) return trimmed;
    if (trimmed.startsWith('/jobs/')) return `${BASE_URL}${trimmed}`;
    return `${BASE_URL}/jobs/${trimmed}`;
}

export function buildLogoUrl(logoImage: string | null | undefined): string | null {
    if (!logoImage?.trim()) return null;
    const file = logoImage.replace(/^\//, '');
    return `${RESOURCES_URL}/profileimages/logos/thumbs/${file}`;
}

export function normalizeCompanyPath(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
        const url = new URL(normalizeReedUrl(trimmed));
        return url.pathname.replace(/\/$/, '') || '';
    } catch {
        return trimmed.startsWith('/') ? trimmed.replace(/\/$/, '') : `/${trimmed}`.replace(/\/$/, '');
    }
}