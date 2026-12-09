import type { JobDatePosted, JobRemote, JobType } from '../types.js';

export interface SearchUrlOptions {
    query: string;
    location?: string;
    language?: string;
    country?: string;
    domain?: string;
    uule?: string;
    uds?: string;
    chips?: string;
    radiusKm?: number | null;
    datePosted?: JobDatePosted;
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    nextPageToken?: string | null;
}

const DATE_POSTED_QUERY: Record<JobDatePosted, string | undefined> = {
    any: undefined,
    day: 'since yesterday',
    week: 'in the last week',
    month: 'in the last month',
};

const JOB_TYPE_QUERY: Record<JobType, string> = {
    full_time: 'full time',
    part_time: 'part time',
    contract: 'contract',
    internship: 'internship',
    temporary: 'temporary',
};

const REMOTE_QUERY: Record<JobRemote, string> = {
    remote: 'remote',
    hybrid: 'hybrid',
    onsite: 'on site',
};

export function buildSearchQueryText(options: Pick<SearchUrlOptions, 'query' | 'location' | 'datePosted' | 'jobTypes' | 'jobRemote'>): string {
    const parts = [options.query.trim()];
    if (options.location?.trim()) parts.push(`near ${options.location.trim()}`);
    const datePart = options.datePosted ? DATE_POSTED_QUERY[options.datePosted] : undefined;
    if (datePart) parts.push(datePart);
    for (const type of options.jobTypes ?? []) parts.push(JOB_TYPE_QUERY[type]);
    for (const remote of options.jobRemote ?? []) parts.push(REMOTE_QUERY[remote]);
    if (!parts.some((p) => /\bjob(s)?\b/i.test(p))) parts.push('jobs');
    return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function buildSearchUrl(options: SearchUrlOptions): string {
    const domain = (options.domain ?? 'google.com').replace(/^https?:\/\//, '');
    const params = new URLSearchParams();
    params.set('q', buildSearchQueryText(options));
    params.set('udm', '8');
    params.set('hl', options.language ?? 'en');
    params.set('gl', options.country ?? 'us');
    if (options.uule) params.set('uule', options.uule);
    if (options.uds) params.set('uds', options.uds);
    if (options.chips) params.set('chips', options.chips);
    if (options.radiusKm != null && options.radiusKm > 0) params.set('lrad', String(options.radiusKm));
    if (options.nextPageToken) params.set('next_page_token', options.nextPageToken);
    return `https://www.${domain}/search?${params.toString()}`;
}

export function extractHtidocid(url: string | null | undefined): string | null {
    if (!url) return null;
    const match = /htidocid=([^&#]+)/i.exec(url);
    return match ? decodeURIComponent(match[1]) : null;
}

export function normalizeShareLink(url: string | null | undefined, domain = 'google.com'): string | null {
    if (!url) return null;
    if (url.startsWith('http')) return url.split('#')[0];
    if (url.startsWith('/')) return `https://www.${domain}${url.split('#')[0]}`;
    return `https://www.${domain}/${url.split('#')[0]}`;
}

export function buildJobDetailUrl(
    shareLink: string | null | undefined,
    query: string,
    htidocid: string | null,
    language = 'en',
    domain = 'google.com',
): string | null {
    if (shareLink) return normalizeShareLink(shareLink, domain);
    if (!htidocid) return null;
    const params = new URLSearchParams({
        ibp: 'htl;jobs',
        q: query,
        htidocid,
        hl: language,
        shndl: '-1',
    });
    return `https://www.${domain}/search?${params.toString()}`;
}