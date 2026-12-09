/**
 * Contact extraction from a business's own website.
 *
 * Pure functions only — no networking — so the behaviour is easy to reason
 * about and reuse. Everything is best-effort and additive: a page that yields
 * nothing simply yields nothing, and no value is ever invented.
 */

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/** Hosts that must never be treated as a venue's own website. */
const BLOCKED_SITE_HOSTS = [
    'resy',
    'opentable',
    'tripadvisor',
    'yelp',
    'google.',
    'goo.gl',
    'gstatic',
    'googleusercontent',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'x.com',
    'tiktok.com',
    'youtube.com',
    'linkedin.com',
    'grubhub',
    'doordash',
    'ubereats',
    'seamless',
    'cloudflare',
    'akamai',
    'wixpress',
    'sentry',
];

/** Addresses that are never a usable contact. */
const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com',
    'example.org',
    'domain.com',
    'yourdomain.com',
    'email.com',
    'sentry.io',
    'sentry-next',
    'wixpress.com',
    'schema.org',
    'google.com',
    'googlemail.com.sentry',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'youtube.com',
    'godaddy.com',
    'squarespace.com',
    'cloudflare.com',
];

/** Local parts that indicate a machine address rather than a person or desk. */
const BLOCKED_LOCAL_PARTS = [
    'noreply',
    'no-reply',
    'donotreply',
    'do-not-reply',
    'mailer-daemon',
    'postmaster',
    'abuse@',
    'privacy@',
    'dmca@',
    'user',
    'username',
    'youremail',
    'your-email',
    'name@',
    'email@',
];

/** Role mailboxes that are still useful for outreach, but not a named person. */
const ROLE_LOCAL_PARTS = [
    'info',
    'hello',
    'contact',
    'hi',
    'admin',
    'office',
    'team',
    'sales',
    'enquiries',
    'inquiries',
    'enquiry',
    'inquiry',
    'general',
    'mail',
    'support',
    'press',
    'media',
    'events',
    'reservations',
    'reservation',
    'booking',
    'bookings',
    'jobs',
    'careers',
    'hr',
];

const SOCIAL_HOSTS: Array<{ key: 'instagram' | 'facebook' | 'x' | 'tiktok' | 'youtube'; match: string[] }> = [
    { key: 'instagram', match: ['instagram.com'] },
    { key: 'facebook', match: ['facebook.com'] },
    { key: 'x', match: ['twitter.com', 'x.com'] },
    { key: 'tiktok', match: ['tiktok.com'] },
    { key: 'youtube', match: ['youtube.com', 'youtu.be'] },
];

export function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
        return '';
    }
}

/** Normalise a link into a usable website URL, or null when it is not one. */
export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    let url = rawUrl.trim();
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//i.test(url)) {
        if (!/^[a-z0-9.-]+\.[a-z]{2,}/i.test(url)) return null;
        url = `https://${url}`;
    }
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        const host = parsed.hostname.toLowerCase();
        if (BLOCKED_SITE_HOSTS.some((blocked) => host.includes(blocked))) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

export function isUsableEmail(email: string): boolean {
    const lower = email.trim().toLowerCase();
    if (!lower.includes('@')) return false;
    const [local, domain, ...rest] = lower.split('@');
    if (!local || !domain || rest.length) return false;
    if (!/^[a-z0-9._%+-]+$/.test(local)) return false;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return false;
    if (local.length > 64 || domain.length > 255) return false;
    if (/\.(png|jpe?g|webp|gif|svg|css|js|woff2?)$/i.test(lower)) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((fragment) => domain.includes(fragment))) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => local === part || `${local}@` === part)) return false;
    // Common placeholder noise.
    if (/^(test|example|sample|domain|email|yourname|someone)$/.test(local)) return false;
    return true;
}

/** True for shared/role mailboxes rather than a named person. */
export function isGenericEmail(email: string): boolean {
    const local = email.trim().toLowerCase().split('@')[0] ?? '';
    if (!local) return true;
    const base = local.split(/[._-]/)[0] ?? local;
    return ROLE_LOCAL_PARTS.includes(local) || ROLE_LOCAL_PARTS.includes(base);
}

export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        try {
            const email = decodeURIComponent(match[1]).trim().toLowerCase();
            if (isUsableEmail(email)) found.add(email);
        } catch {
            /* malformed escape — skip */
        }
    }

    for (const match of html.match(EMAIL_PATTERN) ?? []) {
        const email = match.toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

export function extractSocialsFromHtml(html: string): string[] {
    const found = new Set<string>();
    for (const match of html.matchAll(/href=["'](https?:\/\/[^"'\s]+)["']/gi)) {
        const host = hostOf(match[1]);
        if (!host) continue;
        if (SOCIAL_HOSTS.some((entry) => entry.match.some((needle) => host === needle || host.endsWith(`.${needle}`)))) {
            found.add(match[1].split('?')[0]!.replace(/\/+$/, ''));
        }
    }
    return [...found].slice(0, 8);
}

/** Map collected social URLs onto their platform field. */
export function socialsByPlatform(socials: string[]): Record<'instagram' | 'facebook' | 'x' | 'tiktok' | 'youtube', string | null> {
    const out = { instagram: null, facebook: null, x: null, tiktok: null, youtube: null } as Record<
        'instagram' | 'facebook' | 'x' | 'tiktok' | 'youtube',
        string | null
    >;
    for (const social of socials) {
        const host = hostOf(social);
        for (const entry of SOCIAL_HOSTS) {
            if (out[entry.key]) continue;
            if (entry.match.some((needle) => host === needle || host.endsWith(`.${needle}`))) {
                out[entry.key] = social;
            }
        }
    }
    return out;
}

export function mergeEmails(...lists: Array<string[] | undefined>): string[] {
    const merged = new Set<string>();
    for (const list of lists) for (const email of list ?? []) merged.add(email);
    return [...merged];
}

/** Same-site links that plausibly lead to contact information. */
export function findContactLinks(html: string, baseUrl: string, maxLinks = 4): string[] {
    const baseHost = hostOf(baseUrl);
    if (!baseHost) return [];

    const links = new Set<string>();
    for (const match of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)) {
        const href = match[1];
        const text = match[2].replace(/<[^>]+>/g, ' ').toLowerCase();

        let absolute: URL;
        try {
            absolute = new URL(href, baseUrl);
        } catch {
            continue;
        }
        if (hostOf(absolute.toString()) !== baseHost) continue;
        if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') continue;
        if (/contact|about|imprint|impressum|press|info|team|careers|jobs/i.test(`${href} ${text}`)) {
            links.add(absolute.toString().split('?')[0]!);
        }
        if (links.size >= maxLinks) break;
    }
    return [...links];
}

export type FetchPageFn = (url: string) => Promise<string | null>;

export interface WebsiteContacts {
    emails: string[];
    socials: string[];
    website: string;
}

/**
 * Read a business's website — the landing page first, then a handful of
 * contact/about pages — and collect contact details. Best-effort; never throws.
 */
export async function crawlWebsiteForContacts(
    website: string,
    fetchPage: FetchPageFn,
    maxContactPages = 4,
): Promise<WebsiteContacts> {
    const emails = new Set<string>();
    const socials = new Set<string>();

    const home = await fetchPage(website);
    if (!home) return { emails: [], socials: [], website };

    for (const email of extractEmailsFromHtml(home)) emails.add(email);
    for (const social of extractSocialsFromHtml(home)) socials.add(social);

    // Only chase deeper pages while no address has been found — once the site
    // publishes one, extra pages rarely add value for the time they cost.
    if (!emails.size) {
        const links = findContactLinks(home, website, maxContactPages);
        const pages = await Promise.all(links.map((link) => fetchPage(link).catch(() => null)));
        for (const page of pages) {
            if (!page) continue;
            for (const email of extractEmailsFromHtml(page)) emails.add(email);
            for (const social of extractSocialsFromHtml(page)) socials.add(social);
        }
    }

    // Prefer a reachable role mailbox over an auto-generated one.
    const ordered = [...emails].sort((left, right) => Number(isGenericEmail(left)) - Number(isGenericEmail(right)));
    return { emails: ordered, socials: [...socials], website };
}
