/**
 * Directory path helpers: turning what a user types into a browsable
 * directory path, and recognising company profile links.
 */

const DIRECTORY_HOST = 'clutch.co';

/** Remove a leading/trailing slash and collapse doubled slashes. */
function trimPath(path: string): string {
    return path.replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
}

/**
 * Slugify one human value into a directory segment.
 * Accents are folded, `&` becomes `and`, everything else that is not a letter
 * or digit becomes a dash.
 */
export function slugify(value: string): string {
    return value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * Markets that mean "the whole country" — the unfiltered directory already
 * covers them, so they contribute no segment.
 */
const WHOLE_COUNTRY = new Set(['us', 'usa', 'united-states', 'america', 'united-states-of-america']);

/** Values that map onto a different directory segment than their literal slug. */
const LOCATION_ALIASES: Record<string, string> = {
    'new-york-city': 'new-york',
    nyc: 'new-york',
    'washington-dc': 'washington-dc',
    'great-britain': 'uk',
    'united-kingdom': 'uk',
};

/**
 * Turn a user-typed market into a directory segment.
 * A trailing qualifier is dropped — "New York, NY" and "Chicago, Illinois"
 * both name the same market as the city alone.
 */
export function normalizeLocation(raw: string): string {
    const first = (raw || '').split(',')[0] ?? '';
    const slug = slugify(first);
    if (!slug) return '';
    if (WHOLE_COUNTRY.has(slug)) return '';
    return LOCATION_ALIASES[slug] ?? slug;
}

/**
 * Turn a user-typed service into a directory path.
 *
 * Accepts a bare path (`developers`, `agencies/digital-marketing`) or a full
 * directory link, from which the path is taken. Profile links are rejected —
 * those belong in the company-URL feature.
 */
export function normalizeService(raw: string): { path: string; error?: string } {
    const value = (raw || '').trim();
    if (!value) return { path: '', error: 'empty' };

    let path = value;
    if (/^https?:\/\//i.test(value)) {
        let parsed: URL;
        try {
            parsed = new URL(value);
        } catch {
            return { path: '', error: 'not_a_directory_link' };
        }
        if (!parsed.hostname.replace(/^www\./i, '').toLowerCase().endsWith(DIRECTORY_HOST)) {
            return { path: '', error: 'not_a_directory_link' };
        }
        path = parsed.pathname;
    }

    path = trimPath(path);
    if (!path) return { path: '', error: 'empty' };
    if (path.startsWith('profile/')) return { path: '', error: 'profile_link' };

    // Each segment is slugified so "Digital Marketing" and "digital-marketing"
    // both reach the same directory.
    const segments = path
        .split('/')
        .map((segment) => slugify(decodeURIComponent(segment)))
        .filter(Boolean);
    if (!segments.length) return { path: '', error: 'empty' };

    return { path: segments.join('/') };
}

/** Build a directory URL for a service path, optional market, and page. */
export function buildDirectoryUrl(options: { servicePath: string; location?: string; page?: number }): string {
    const segments = [trimPath(options.servicePath)];
    const location = (options.location || '').trim();
    if (location) segments.push(location);
    const url = new URL(`https://${DIRECTORY_HOST}/${segments.filter(Boolean).join('/')}`);
    if (options.page && options.page > 1) url.searchParams.set('page', String(options.page));
    return url.toString();
}

/** Build a company profile URL from a profile slug. */
export function buildProfileUrl(slug: string): string {
    return `https://${DIRECTORY_HOST}/profile/${slugify(slug)}`;
}

/** Add / replace the page parameter on any directory or profile URL. */
export function withPage(url: string, page: number): string {
    const parsed = new URL(url);
    if (page > 1) parsed.searchParams.set('page', String(page));
    else parsed.searchParams.delete('page');
    return parsed.toString();
}

/**
 * Path segments that sit under `/profile/` without being a company.
 * Paid placements route their headline link through one of these, so accepting
 * one would collect a tracking hop instead of a company.
 */
const NON_COMPANY_PROFILE_PATHS = new Set(['redirect', 'search', 'login', 'signup']);

/** A company page path: `/profile/<slug>` with a slug-shaped final segment. */
export function companyPathSlug(pathname: string): string | undefined {
    const match = /^\/profile\/([a-z0-9][a-z0-9-]*)\/?$/i.exec(pathname);
    const slug = match?.[1]?.toLowerCase();
    if (!slug || NON_COMPANY_PROFILE_PATHS.has(slug)) return undefined;
    return slug;
}

/** True when a link points at a company profile on this directory. */
export function isCompanyProfileUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        if (!parsed.hostname.replace(/^www\./i, '').toLowerCase().endsWith(DIRECTORY_HOST)) return false;
        return companyPathSlug(parsed.pathname) !== undefined;
    } catch {
        return false;
    }
}

/** Canonical company profile link: host + `/profile/<slug>`, no query or hash. */
export function cleanProfileUrl(url: string): string {
    try {
        const slug = companyPathSlug(new URL(url).pathname);
        return slug ? buildProfileUrl(slug) : url;
    } catch {
        return url;
    }
}

/** The profile slug that identifies a company (`/profile/simform` → `simform`). */
export function extractProfileId(url: string): string | undefined {
    try {
        return companyPathSlug(new URL(url).pathname);
    } catch {
        return undefined;
    }
}

/** Resolve a possibly relative link against the directory host. */
export function absoluteUrl(href: string, base = `https://${DIRECTORY_HOST}/`): string {
    const value = (href || '').trim();
    if (!value) return '';
    try {
        return new URL(value, base).toString();
    } catch {
        return value;
    }
}

/**
 * The page number announced for the next directory page, when the markup
 * exposes one. Used to stop paging once the directory stops offering more.
 */
export function highestPageFromLinks(hrefs: string[]): number {
    let highest = 1;
    for (const href of hrefs) {
        const match = /[?&]page=(\d+)/.exec(href);
        if (!match) continue;
        const page = Number.parseInt(match[1]!, 10);
        if (Number.isFinite(page) && page > highest) highest = page;
    }
    return highest;
}
