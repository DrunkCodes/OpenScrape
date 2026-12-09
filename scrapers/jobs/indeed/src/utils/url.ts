const COUNTRY_BASE: Record<string, string> = {
    us: 'https://www.indeed.com',
    uk: 'https://uk.indeed.com',
    ca: 'https://ca.indeed.com',
    au: 'https://au.indeed.com',
    de: 'https://de.indeed.com',
    fr: 'https://fr.indeed.com',
};

export function resolveBaseUrl(country = 'us'): string {
    const key = country.trim().toLowerCase();
    return COUNTRY_BASE[key] ?? `https://${key}.indeed.com`;
}

export function isIndeedUrl(url: string): boolean {
    return /^https?:\/\/([\w-]+\.)?indeed\.com\//i.test(url.trim());
}

export function parseJobKey(input: string): string | null {
    const trimmed = input.trim();
    if (!trimmed) return null;

    const jkParam = /[?&]jk=([a-f0-9]+)/i.exec(trimmed);
    if (jkParam) return jkParam[1];

    const viewMatch = /\/viewjob\?jk=([a-f0-9]+)/i.exec(trimmed);
    if (viewMatch) return viewMatch[1];

    const clkMatch = /[?&]jk=([a-f0-9]+)/i.exec(trimmed);
    if (clkMatch) return clkMatch[1];

    if (/^[a-f0-9]{16}$/i.test(trimmed)) return trimmed;
    return null;
}

export function buildJobUrl(baseUrl: string, jobKey: string): string {
    return `${baseUrl}/viewjob?jk=${jobKey}`;
}

export function absolutizeIndeedUrl(baseUrl: string, href: string | null | undefined): string | null {
    if (!href) return null;
    if (href.startsWith('http')) return href.split('?')[0];
    if (href.startsWith('/')) return `${baseUrl}${href.split('?')[0]}`;
    return `${baseUrl}/${href.split('?')[0]}`;
}

/** Convert a company display name to an Indeed /cmp/{slug}/jobs slug. */
export function companyToSlug(company: string): string {
    return company
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}