import type { SeekSiteConfig } from '../types.js';

const SEEK_SITES: Record<string, SeekSiteConfig> = {
    au: {
        baseUrl: 'https://www.seek.com.au',
        seekSite: 'candidate-seek-au',
        proxyCountry: 'AU',
        label: 'Australia',
    },
    nz: {
        baseUrl: 'https://www.seek.co.nz',
        seekSite: 'candidate-seek-nz',
        proxyCountry: 'NZ',
        label: 'New Zealand',
    },
    uk: {
        baseUrl: 'https://www.seek.co.uk',
        seekSite: 'candidate-seek-uk',
        proxyCountry: 'GB',
        label: 'United Kingdom',
    },
    sg: {
        baseUrl: 'https://www.seek.com.sg',
        seekSite: 'candidate-seek-sg',
        proxyCountry: 'SG',
        label: 'Singapore',
    },
    hk: {
        baseUrl: 'https://www.seek.com.hk',
        seekSite: 'candidate-seek-hk',
        proxyCountry: 'HK',
        label: 'Hong Kong',
    },
    id: {
        baseUrl: 'https://www.seek.co.id',
        seekSite: 'candidate-seek-id',
        proxyCountry: 'ID',
        label: 'Indonesia',
    },
    th: {
        baseUrl: 'https://www.seek.co.th',
        seekSite: 'candidate-seek-th',
        proxyCountry: 'TH',
        label: 'Thailand',
    },
    my: {
        baseUrl: 'https://www.jobstreet.com.my',
        seekSite: 'candidate-jobstreet-my',
        proxyCountry: 'MY',
        label: 'Malaysia',
    },
    ph: {
        baseUrl: 'https://www.jobstreet.com.ph',
        seekSite: 'candidate-jobstreet-ph',
        proxyCountry: 'PH',
        label: 'Philippines',
    },
};

export function resolveSeekSite(country = 'au'): SeekSiteConfig {
    const key = country.trim().toLowerCase();
    return SEEK_SITES[key] ?? SEEK_SITES.au;
}

export function isSeekUrl(url: string): boolean {
    return /^https?:\/\/(www\.)?(seek\.(com|co)\.|jobstreet\.com\.)/i.test(url.trim());
}

export function parseJobKey(input: string): string | null {
    const trimmed = input.trim();
    if (!trimmed) return null;

    const pathMatch = /\/job\/(\d{6,})/i.exec(trimmed);
    if (pathMatch) return pathMatch[1];

    if (/^\d{6,}$/.test(trimmed)) return trimmed;
    return null;
}

export function buildJobUrl(baseUrl: string, jobKey: string): string {
    return `${baseUrl}/job/${jobKey}`;
}

export function absolutizeSeekUrl(baseUrl: string, href: string | null | undefined): string | null {
    if (!href) return null;
    if (href.startsWith('http')) return href.split('?')[0];
    if (href.startsWith('/')) return `${baseUrl}${href.split('?')[0]}`;
    return `${baseUrl}/${href.split('?')[0]}`;
}

export function buildSearchSourceUrl(baseUrl: string, keywords: string, where: string, page = 1): string {
    const slug = keywords
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'jobs';

    const locationSlug = where
        .trim()
        .replace(/\s+/g, '-')
        .replace(/[^a-zA-Z0-9-]+/g, '');

    const path = locationSlug ? `/${slug}-jobs/in-${locationSlug}` : `/${slug}-jobs`;
    return page > 1 ? `${baseUrl}${path}?page=${page}` : `${baseUrl}${path}`;
}