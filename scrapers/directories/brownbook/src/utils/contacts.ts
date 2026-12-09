/**
 * Contact extraction: obfuscation-aware email discovery, social profile
 * extraction, and a bounded same-domain contact-page lookup on the business's
 * own website.
 *
 * Speed rules: the homepage is fetched once, the body is capped before it is
 * scanned, a contact page is only followed when the homepage gave up nothing,
 * and one website shared by several listings is only ever visited once per run.
 */

import * as cheerio from 'cheerio';
import type { BusinessRecord } from '../types.js';
import type { BrownbookClient } from './brownbookClient.js';

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com',
    'example.org',
    'domain.com',
    'yourdomain.com',
    'email.com',
    'sentry.io',
    'wixpress.com',
    'schema.org',
    'google.com',
    'googleusercontent.com',
    'gstatic.com',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'youtube.com',
    'linkedin.com',
    'yelp.com',
    'manta.com',
    'tiktok.com',
    'pinterest.com',
    'cloudflare.com',
    'akamai.net',
    'akamaized.net',
    'amazonaws.com',
    'wix.com',
    'squarespace.com',
    'shopify.com',
    'wordpress.com',
    'godaddy.com',
    'networksolutions.com',
    'namecheap.com',
    'bluehost.com',
    'hostgator.com',
    'siteground.com',
    'klaviyo.com',
    'mailchimp.com',
    'zendesk.com',
    'intercom.io',
    'hubspot.com',
];

const BLOCKED_LOCAL_PARTS = [
    'noreply',
    'no-reply',
    'donotreply',
    'mailer-daemon',
    'postmaster',
    'user',
    'username',
    'youremail',
    'email',
    'name',
    'accessibility',
    'webmaster',
    'sentry',
    'test',
    'filler',
    'placeholder',
    'johndoe',
    'janedoe',
    'sample',
];

const SOCIAL_HOSTS = [
    'facebook.com',
    'instagram.com',
    'linkedin.com',
    'twitter.com',
    'x.com',
    'youtube.com',
    'tiktok.com',
    'pinterest.com',
];

// Paths that live on a social host but are not a profile: tracking pixels,
// share/intent widgets, embeds and player URLs.
const NON_PROFILE_SOCIAL_PATHS =
    /(^|\/)(tr|pixel|plugins|dialog|sharer|share|share\.php|intent|connect|v\d+\.\d+|embed|player|fbml|widgets?)(\/|$)/i;

function normalizeCandidate(raw: string): string {
    let email = raw.trim().toLowerCase();
    try {
        email = decodeURIComponent(email);
    } catch {
        /* leave as-is when not percent-encoded */
    }
    return email.replace(/^[\s"'<>]+|[\s"'<>.,;:)]+$/g, '');
}

function isUsableEmail(email: string): boolean {
    const [local, domain] = email.split('@');
    if (!local || !domain) return false;
    if (!domain.includes('.')) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((f) => domain.includes(f))) return false;
    if (BLOCKED_LOCAL_PARTS.some((p) => local.startsWith(p))) return false;
    if (/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(domain)) return false;
    if (/^[0-9a-f]{16,}$/.test(local)) return false;
    return true;
}

/**
 * Extract emails from any page. Contact links are read first — they are the
 * strongest signal — then the page text, then protected addresses.
 */
export function extractEmails(html: string): string[] {
    const found = new Set<string>();

    for (const m of html.matchAll(/href=["']mailto:([^"'?>]+)/gi)) {
        const email = normalizeCandidate(m[1]!);
        if (isUsableEmail(email)) found.add(email);
    }

    for (const m of html.matchAll(EMAIL_PATTERN)) {
        const email = normalizeCandidate(m[0]);
        if (isUsableEmail(email)) found.add(email);
    }

    // Protected email addresses are published as a hex blob next to the link.
    for (const m of html.matchAll(/data-cfemail="([0-9a-f]+)"/gi)) {
        try {
            const hex = m[1]!;
            const key = Number.parseInt(hex.slice(0, 2), 16);
            let decoded = '';
            for (let i = 2; i < hex.length; i += 2) {
                decoded += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16) ^ key);
            }
            const email = normalizeCandidate(decoded);
            if (isUsableEmail(email)) found.add(email);
        } catch {
            /* ignore malformed blobs */
        }
    }

    return [...found];
}

/**
 * Which social platform a URL belongs to, or null.
 * Matching is on the HOST, never a substring: a business site like
 * `dentistinaustintx.com` contains "x.com" and must not be mistaken for X.
 */
export function socialPlatformOf(url: string): string | null {
    try {
        const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
        const match = SOCIAL_HOSTS.find((s) => host === s || host.endsWith(`.${s}`));
        if (!match) return null;
        // x.com and twitter.com are the same platform — one key keeps "one
        // profile per platform" true when a page links both.
        return match === 'x.com' ? 'twitter.com' : match;
    } catch {
        return null;
    }
}

/**
 * Reduce a list of social URLs to at most one per platform, dropping pixels,
 * share widgets and asset links. Shortest URL wins: a profile root is cleaner
 * than a deep permalink.
 */
export function dedupeSocials(urls: string[]): string[] {
    const byPlatform = new Map<string, string>();
    for (const raw of urls) {
        const url = raw.replace(/["'<>]+$/, '');
        if (/\.(jpe?g|png|gif|webp|svg|css|js|ico|woff2?)$/i.test(url)) continue;
        const platform = socialPlatformOf(url);
        if (!platform) continue;
        let path = '';
        try {
            path = new URL(url).pathname;
        } catch {
            continue;
        }
        if (NON_PROFILE_SOCIAL_PATHS.test(path)) continue;
        const clean = url.split('?')[0]!.replace(/\/+$/, '');
        const current = byPlatform.get(platform);
        if (!current || clean.length < current.length) byPlatform.set(platform, clean);
    }
    return [...byPlatform.values()].slice(0, 8);
}

/** Collect social profile URLs from any page — at most one per platform. */
export function extractSocials(html: string): string[] {
    const candidates: string[] = [];
    for (const m of html.matchAll(/https?:\/\/[^"'\s<>]+/g)) {
        candidates.push(m[0]);
    }
    return dedupeSocials(candidates);
}

/** True when a URL is a social profile (never treated as the business website). */
export function isSocialUrl(url: string): boolean {
    return socialPlatformOf(url) !== null;
}

/**
 * Page window that is actually scanned for contact details: everything on a
 * normal page, and head + tail on a very large one — contact details live in
 * the navigation and the footer, never in the middle.
 */
function scanWindow(body: string): string {
    const HEAD = 400_000;
    const TAIL = 300_000;
    if (body.length <= HEAD + TAIL) return body;
    return `${body.slice(0, HEAD)}\n${body.slice(-TAIL)}`;
}

/**
 * Find a same-site contact (or about) page from a homepage's links.
 * Absolute links are the norm on modern sites, so they are accepted whenever
 * they stay on the same host (or a subdomain of it).
 */
function findContactPath(homeHtml: string, website: string): string | undefined {
    let siteHost = '';
    try {
        siteHost = new URL(website).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
        return undefined;
    }

    const selectors = [
        'a[href*="contact-us"]',
        'a[href*="contactus"]',
        'a[href*="contact"]',
        'a[href*="about-us"]',
        'a[href*="/about"]',
    ];

    try {
        const $ = cheerio.load(homeHtml);
        for (const sel of selectors) {
            for (const el of $(sel).toArray()) {
                const href = ($(el).attr('href') || '').trim();
                if (!href || /^#|^mailto:|^tel:|^javascript:/i.test(href)) continue;
                if (/^https?:\/\//i.test(href)) {
                    try {
                        const host = new URL(href).hostname.replace(/^www\./i, '').toLowerCase();
                        if (host === siteHost || host.endsWith(`.${siteHost}`)) return href;
                    } catch {
                        /* ignore malformed link */
                    }
                    continue;
                }
                if (href.startsWith('/') || /^[\w.-]+\.(html?|php|aspx?)$/i.test(href)) {
                    return new URL(href, `https://${siteHost}`).toString();
                }
            }
        }
    } catch {
        /* ignore */
    }
    return undefined;
}

interface SiteContacts {
    emails: string[];
    socials: string[];
}

/**
 * One website shared by several listings (a group practice, a franchise, a
 * multi-location chain) must only be visited once per run. Bounded so a huge
 * run cannot grow the map without limit.
 */
const SITE_CACHE_LIMIT = 400;
const siteCache = new Map<string, Promise<SiteContacts>>();

export function resetSiteCache(): void {
    siteCache.clear();
}

function hostKey(website: string): string {
    try {
        return new URL(website).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
        return website.toLowerCase();
    }
}

/** Homepage first; the contact page only when the homepage gave nothing. */
async function crawlSite(client: BrownbookClient, website: string): Promise<SiteContacts> {
    const empty: SiteContacts = { emails: [], socials: [] };
    let home = '';
    try {
        const res = await client.fetchSiteHtml(website);
        if (res.status === 200) home = res.body;
    } catch {
        /* site unreachable — enrichment is best-effort */
    }
    if (!home) return empty;

    const homeWindow = scanWindow(home);
    let emails = extractEmails(homeWindow);
    let socials = extractSocials(homeWindow);

    // Only worth a second visit when the homepage gave up nothing.
    if (!emails.length) {
        const contactUrl = findContactPath(home, website);
        if (contactUrl) {
            try {
                const res = await client.fetchSiteHtml(contactUrl);
                if (res.status === 200 && res.body) {
                    const window = scanWindow(res.body);
                    emails = extractEmails(window);
                    socials = dedupeSocials([...socials, ...extractSocials(window)]);
                }
            } catch {
                /* ignore */
            }
        }
    }

    return { emails, socials: socials.slice(0, 8) };
}

async function contactsForSite(client: BrownbookClient, website: string): Promise<SiteContacts> {
    const key = hostKey(website);
    const cached = siteCache.get(key);
    if (cached) return cached;

    const pending = crawlSite(client, website).catch(() => ({ emails: [], socials: [] }) as SiteContacts);
    if (siteCache.size >= SITE_CACHE_LIMIT) siteCache.clear();
    siteCache.set(key, pending);
    return pending;
}

/**
 * Lead enrichment: hunt the business's own website for emails and social
 * profiles. Best-effort — an unreachable or email-free site simply contributes
 * nothing, and the row is still exported.
 */
export async function enrichFromWebsite(
    client: BrownbookClient,
    rec: BusinessRecord,
): Promise<Partial<BusinessRecord>> {
    const out: Partial<BusinessRecord> = {};
    if (!rec.website) return out;

    const { emails, socials } = await contactsForSite(client, rec.website);

    if (emails.length) {
        out.emails = emails;
        out.email = emails[0];
    }

    if (socials.length) {
        out.socials = socials;
        out.instagram = socials.find((u) => socialPlatformOf(u) === 'instagram.com');
        out.facebook = socials.find((u) => socialPlatformOf(u) === 'facebook.com');
        out.linkedin = socials.find((u) => socialPlatformOf(u) === 'linkedin.com');
        out.twitter = socials.find((u) => ['twitter.com', 'x.com'].includes(socialPlatformOf(u) ?? ''));
    }

    return out;
}
