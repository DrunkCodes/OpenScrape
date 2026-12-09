export interface ParsedSearchUrl {
    keyword: string | null;
    location: string | null;
    locationId: number | null;
    locationType: string | null;
    jobId: string | null;
    originalUrl: string;
}

const GLASSDOOR_HOST = /glassdoor\.com/i;

export function isGlassdoorUrl(url: string): boolean {
    try {
        return GLASSDOOR_HOST.test(new URL(url).hostname);
    } catch {
        return false;
    }
}

export function parseGlassdoorUrl(url: string): ParsedSearchUrl {
    const parsed = new URL(url);
    const params = parsed.searchParams;
    const result: ParsedSearchUrl = {
        keyword: params.get('sc.keyword') || params.get('keyword') || null,
        location: params.get('locKeyword') || params.get('location') || null,
        locationId: parseIntParam(params.get('locId')),
        locationType: params.get('locT') || null,
        jobId: params.get('jl') || extractJobIdFromPath(parsed.pathname),
        originalUrl: url,
    };
    return result;
}

function parseIntParam(value: string | null): number | null {
    if (!value) return null;
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : null;
}

function extractJobIdFromPath(pathname: string): string | null {
    const jMatch = /[?&]jl=(\d+)/.exec(pathname);
    if (jMatch) return jMatch[1];
    const listingMatch = /job-listing\/[^/]*?(\d{6,})/i.exec(pathname);
    return listingMatch?.[1] ?? null;
}

export function isJobDetailUrl(url: string): boolean {
    return /job-listing\/j\?jl=\d+/i.test(url) || /[?&]jl=\d+/.test(url);
}

export function isSearchUrl(url: string): boolean {
    return /\/Job\/jobs\.htm/i.test(url) || /\/job-search\//i.test(url) || /sc\.keyword=/i.test(url);
}