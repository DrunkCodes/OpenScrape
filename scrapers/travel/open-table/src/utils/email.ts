/** Contact discovery helpers used to enrich restaurant records. */
import { isUsableEmail } from './filters.js';

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const SOCIAL_HOSTS = ['instagram.com', 'facebook.com', 'twitter.com', 'x.com', 'tiktok.com', 'youtube.com'];

/** Hosts that should never be treated as a restaurant's own website. */
const BLOCKED_SITE_HOSTS = [
    'opentable',
    'tripadvisor',
    'yelp',
    'google.',
    'gstatic',
    'googleusercontent',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'x.com',
    'tiktok.com',
    'youtube.com',
    'grubhub',
    'doordash',
    'ubereats',
    'seamless',
    'cloudflare',
    'akamai',
];

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
        return '';
    }
}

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
        const host = parsed.hostname.toLowerCase();
        if (BLOCKED_SITE_HOSTS.some((blocked) => host.includes(blocked))) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();
    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        try {
            const email = decodeURIComponent(match[1]).trim().toLowerCase();
            if (isUsableEmail(email)) found.add(email);
        } catch {
            /* ignore malformed */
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
    for (const match of html.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) {
        const host = hostOf(match[1]);
        if (SOCIAL_HOSTS.some((social) => host.includes(social))) {
            found.add(match[1].split('?')[0]!.replace(/\/+$/, ''));
        }
    }
    return [...found].slice(0, 8);
}

export function extractWebsitesFromHtml(html: string): string[] {
    const found = new Set<string>();
    for (const match of html.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) {
        const normalized = normalizeWebsiteUrl(match[1]);
        if (normalized) found.add(normalized);
    }
    return [...found];
}

/** Find links on a page that likely lead to contact / about information. */
function findContactLinks(html: string, baseUrl: string): string[] {
    const baseHost = hostOf(baseUrl);
    const links = new Set<string>();
    for (const match of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)) {
        const href = match[1];
        const text = match[2].replace(/<[^>]+>/g, ' ').toLowerCase();
        let absolute: string;
        try {
            absolute = new URL(href, baseUrl).toString();
        } catch {
            continue;
        }
        if (hostOf(absolute) !== baseHost) continue;
        const looksContact =
            /contact|about|imprint|impressum|legal|press|info|team|careers|jobs/i.test(`${href} ${text}`);
        if (looksContact) links.add(absolute.split('?')[0]!);
    }
    return [...links].slice(0, 6);
}

export type FetchPageFn = (url: string) => Promise<string | null>;

export interface ContactResult {
    emails: string[];
    websites: string[];
    socials: string[];
}

/**
 * Visit a restaurant's own website (homepage first, then a handful of contact
 * pages) and collect contact details. Best-effort; never throws.
 */
export async function crawlWebsiteForContacts(
    website: string,
    fetchPage: FetchPageFn,
    maxContactPages = 5,
): Promise<ContactResult> {
    const emails = new Set<string>();
    const websites = new Set<string>([website]);
    const socials = new Set<string>();

    const home = await fetchPage(website);
    if (!home) return { emails: [], websites: [...websites], socials: [] };

    for (const email of extractEmailsFromHtml(home)) emails.add(email);
    for (const social of extractSocialsFromHtml(home)) socials.add(social);

    const contactLinks = findContactLinks(home, website).slice(0, maxContactPages);
    const pages = await Promise.all(contactLinks.map((link) => fetchPage(link).catch(() => null)));
    for (const page of pages) {
        if (!page) continue;
        for (const email of extractEmailsFromHtml(page)) emails.add(email);
        for (const social of extractSocialsFromHtml(page)) socials.add(social);
    }

    return { emails: [...emails], websites: [...websites], socials: [...socials] };
}
