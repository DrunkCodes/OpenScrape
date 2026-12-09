const BASE_URL = 'https://www.ziprecruiter.com';

export function buildJobUrl(listingKey: string): string {
    return `${BASE_URL}/jobs/j?lvk=${encodeURIComponent(listingKey)}`;
}

export function isZipRecruiterUrl(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'www.ziprecruiter.com' || host === 'ziprecruiter.com';
    } catch {
        return false;
    }
}

export function parseListingKey(input: string): string | null {
    const raw = input.trim();
    if (!raw) return null;

    if (/^[A-Za-z0-9_-]{8,}$/.test(raw) && !raw.includes('/') && !raw.includes('.')) {
        return raw;
    }

    try {
        const url = new URL(raw);
        const lvk = url.searchParams.get('lvk') ?? url.searchParams.get('listing_key');
        if (lvk) return lvk;

        const parts = url.pathname.split('/').filter(Boolean);
        const jobsIdx = parts.indexOf('jobs');
        if (jobsIdx >= 0 && parts[jobsIdx + 1] === 'j') {
            const fromQuery = url.searchParams.get('lvk');
            if (fromQuery) return fromQuery;
        }

        const last = parts[parts.length - 1];
        if (last && last.length >= 8) {
            const tailMatch = last.match(/([A-Za-z0-9_-]{10,})$/);
            if (tailMatch) return tailMatch[1];
        }
    } catch {
        // not a URL
    }

    return null;
}