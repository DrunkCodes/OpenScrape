/**
 * Lead detail enrichment for launches.
 * Ported from the proven LeadzKit method (Zillow lead enrichment + the shared
 * lead-enrichment contact extraction): resolve the product's real website,
 * then read publicly available contact details from it — homepage first, then
 * up to three contact pages, with fast-path short-circuiting.
 *
 * IMPORTANT: enrichment is additive. It never filters. Every launch is
 * exported whether or not lead details are found.
 */

import type { LeadContact, SocialProfiles } from '../types.js';
import type { PhClient } from './phClient.js';
import { mapWithConcurrency } from './concurrency.js';

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/** Domains that are never real product contacts. */
const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'example.org', 'domain.com', 'yourdomain.com', 'yourbusiness.com',
    'yoursite.com', 'yourwebsite.com', 'company.com', 'site.com', 'website.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'producthunt.com',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com',
    'protection.outlook.com',
];

/**
 * Local-part fragments that mark automated/placeholder addresses.
 * Deliberately narrow: only system-ish fragments — generic contact local
 * parts like help@, support@, hello@, sales@, info@ ARE real contacts.
 */
const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon', 'daemon',
    'postmaster', 'bounce', 'bounces', 'mailer',
];

/** Exact local parts that are always placeholders (documentation samples). */
const BLOCKED_EMAIL_LOCAL_EXACT = new Set([
    'you', 'yourname', 'your.email', 'youremail', 'yourname@example',
    'john.doe', 'jane.doe', 'johndoe', 'janedoe',
    'name', 'user', 'username', 'test', 'admin',
    'email', 'someone', 'someone@example',
]);

function isUsableEmail(email: string): boolean {
    const lower = email.trim().toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (!local || local.length > 64 || domain.length > 255) return false;
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((p) => local.includes(p))) return false;
    if (BLOCKED_EMAIL_LOCAL_EXACT.has(local)) return false;
    if (BLOCKED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg|css|js)$/i.test(lower)) return false;
    // Pure-numeric or single-character local parts are junk.
    if (/^\d+$/.test(local) || local.length < 2) return false;
    return true;
}

/** Prefer mailto links; keep order so the first (usually primary) contact wins. */
export function extractEmailsFromHtml(html: string): string[] {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const push = (email: string) => {
        if (isUsableEmail(email) && !seen.has(email)) {
            seen.add(email);
            ordered.push(email);
        }
    };

    // Priority 1: mailto: links
    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        try {
            push(decodeURIComponent(match[1]).trim());
        } catch {
            push(match[1].trim());
        }
    }

    // Priority 2: emails in text (obfuscated "(at)"/"[at]" forms too)
    for (const match of html.matchAll(EMAIL_REGEX)) {
        push(match[0]);
    }
    for (const match of html.matchAll(/[a-zA-Z0-9._%+-]+\s*(?:\(|\[)\s*at\s*(?:\)|\])\s*[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/gi)) {
        push(match[0].replace(/\s*(?:\(|\[)\s*at\s*(?:\)|\])\s*/i, '@'));
    }

    return ordered;
}

// ---------------------------------------------------------------------------
// Phone extraction
// ---------------------------------------------------------------------------

const PHONE_PATTERN = /(?:\+1[-.\s]?)?\(\d{3}\)[-\s]?\d{3}[-.\s]?\d{4}|\+1[-.\s]?\d{3}[-.\s]?\d{3}[-.\s]?\d{4}/g;

function isValidPhone(raw: string): boolean {
    const digits = raw.replace(/[^\d]/g, '');
    if (digits.length === 11 && digits.startsWith('1')) {
        // US area codes never start with 0 or 1.
        return /^[2-9]/.test(digits.slice(1, 2)) && /^[2-9]/.test(digits.slice(4, 5));
    }
    if (digits.length === 10) {
        return /^[2-9]/.test(digits.slice(0, 1)) && /^[2-9]/.test(digits.slice(3, 4));
    }
    return false;
}

function normalizePhone(raw: string): string {
    const digits = raw.replace(/[^\d]/g, '');
    if (digits.length === 11 && digits.startsWith('1')) {
        return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
    }
    if (digits.length === 10) {
        return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    return raw;
}

export function extractPhonesFromHtml(html: string): string[] {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const push = (phone: string) => {
        if (isValidPhone(phone) && !seen.has(phone)) {
            seen.add(phone);
            ordered.push(phone);
        }
    };

    // Priority 1: tel: links (most reliable — always a real contact number)
    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        try {
            push(normalizePhone(decodeURIComponent(match[1]).trim()));
        } catch {
            push(normalizePhone(match[1].trim()));
        }
    }

    // Priority 2: strictly formatted US numbers in text. The strict pattern
    // requires parentheses or a leading +1 so CSS percentages, IDs, and other
    // digit runs (e.g. "width:107.77777777%") are never mistaken for phones.
    for (const match of html.matchAll(PHONE_PATTERN)) {
        push(normalizePhone(match[0].trim()));
    }

    return ordered.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Social profile extraction
// ---------------------------------------------------------------------------

/** Handle suffixes that are pages, not profiles. */
const SOCIAL_BLOCKLIST = [
    '/share', '/intent', '/home', '/login', '/signup', '/hashtag',
    '/search', '/settings', '/privacy', '/terms', '/status/',
];

function cleanSocialUrl(url: string): string {
    return url.replace(/["'<>\s]+$/, '').replace(/[),.;!]+$/, '');
}

function firstSocialMatch(html: string, pattern: RegExp): string | null {
    for (const match of html.matchAll(pattern)) {
        const url = cleanSocialUrl(match[0]);
        const path = url.replace(/^https?:\/\/[^/]+/i, '').toLowerCase();
        if (SOCIAL_BLOCKLIST.some((fragment) => path.startsWith(fragment) || path.includes(fragment))) {
            continue;
        }
        return url;
    }
    return null;
}

export function extractSocialsFromHtml(html: string): SocialProfiles {
    return {
        twitter: firstSocialMatch(
            html,
            /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?:#!\/)?@?[a-zA-Z0-9_]{2,20}(?=[/?#"'<\s)]|$)/gi,
        ),
        linkedin: firstSocialMatch(
            html,
            /https?:\/\/(?:[a-z]{2,3}\.)?(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9_%-]+/gi,
        ),
        github: firstSocialMatch(
            html,
            /https?:\/\/(?:www\.)?github\.com\/[a-zA-Z0-9_-]+(?=[/?#"'<\s)]|$)/gi,
        ),
        facebook: firstSocialMatch(
            html,
            /https?:\/\/(?:www\.|m\.)?(?:facebook|fb)\.com\/[a-zA-Z0-9_.-]+(?=[/?#"'<\s)]|$)/gi,
        ),
        instagram: firstSocialMatch(
            html,
            /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9_.]+(?=[/?#"'<\s)]|$)/gi,
        ),
        youtube: firstSocialMatch(
            html,
            /https?:\/\/(?:www\.)?youtube\.com\/(?:channel\/|user\/|c\/|@)[a-zA-Z0-9_-]+/gi,
        ),
    };
}

function emptySocials(): SocialProfiles {
    return {
        twitter: null,
        linkedin: null,
        github: null,
        facebook: null,
        instagram: null,
        youtube: null,
    };
}

// ---------------------------------------------------------------------------
// Website contact crawl
// ---------------------------------------------------------------------------

export interface WebsiteContacts {
    emails: string[];
    phones: string[];
    socials: SocialProfiles;
}

function mergeContacts(target: WebsiteContacts, source: WebsiteContacts): void {
    for (const email of source.emails) {
        if (!target.emails.includes(email)) target.emails.push(email);
    }
    for (const phone of source.phones) {
        if (!target.phones.includes(phone)) target.phones.push(phone);
    }
    for (const [key, value] of Object.entries(source.socials)) {
        const k = key as keyof SocialProfiles;
        if (value && !target.socials[k]) target.socials[k] = value;
    }
}

/** Known contact page paths tried when the homepage links give nothing. */
const FALLBACK_CONTACT_PATHS = ['/contact', '/contact-us', '/support', '/about', '/impressum'];

/** Homepage link fragments that lead to contact-ish pages. */
const CONTACT_LINK_PATTERN = /contact|about|support|team|press|impressum|get[-_ ]?in[-_ ]?touch/i;

/** Extract on-site contact page paths from homepage links. */
function findContactPaths(homeHtml: string, base: URL): string[] {
    const paths = new Set<string>();
    for (const match of homeHtml.matchAll(/href=["']([^"']+)["']/gi)) {
        const href = match[1];
        if (!CONTACT_LINK_PATTERN.test(href)) continue;
        if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;
        if (/^https?:\/\//i.test(href)) {
            try {
                const link = new URL(href);
                if (link.hostname.replace(/^www\./, '') === base.hostname.replace(/^www\./, '')) {
                    paths.add(`${link.pathname}${link.search}`.replace(/\/$/, '') || '/');
                }
            } catch {
                /* ignore malformed links */
            }
        } else {
            try {
                const link = new URL(href, base);
                if (link.hostname.replace(/^www\./, '') === base.hostname.replace(/^www\./, '')) {
                    paths.add(`${link.pathname}${link.search}`.replace(/\/$/, '') || '/');
                }
            } catch {
                /* ignore malformed links */
            }
        }
    }
    return [...paths];
}

/**
 * Crawl a product's website for publicly available contact details.
 * Homepage first; if email and phone are both found, stop immediately.
 * Otherwise read up to three contact pages in parallel. No artificial delays.
 */
export async function collectWebsiteContacts(
    client: PhClient,
    websiteUrl: string,
): Promise<WebsiteContacts> {
    const result: WebsiteContacts = { emails: [], phones: [], socials: emptySocials() };

    let base: URL;
    try {
        base = new URL(websiteUrl.startsWith('http') ? websiteUrl : `https://${websiteUrl}`);
    } catch {
        return result;
    }

    const homeHtml = await client.fetchExternalHtml(base.origin);
    if (!homeHtml) return result;

    mergeContacts(result, {
        emails: extractEmailsFromHtml(homeHtml),
        phones: extractPhonesFromHtml(homeHtml),
        socials: extractSocialsFromHtml(homeHtml),
    });

    // Fast path: homepage already has a contact email.
    if (result.emails.length > 0) return result;

    // Find on-site contact pages linked from the homepage, then fall back to
    // the standard contact paths when the homepage links give nothing.
    const linked = findContactPaths(homeHtml, base);
    const pages = [...new Set([...linked, ...FALLBACK_CONTACT_PATHS])].slice(0, 3);

    const crawled = await mapWithConcurrency(pages, 3, async (path) => {
        try {
            const html = await client.fetchExternalHtml(`${base.origin}${path}`);
            return html
                ? {
                      emails: extractEmailsFromHtml(html),
                      phones: extractPhonesFromHtml(html),
                      socials: extractSocialsFromHtml(html),
                  }
                : null;
        } catch {
            return null;
        }
    });

    for (const page of crawled) {
        if (page) mergeContacts(result, page);
    }

    return result;
}

// ---------------------------------------------------------------------------
// Launch lead assembly
// ---------------------------------------------------------------------------

export interface LaunchLeadInput {
    websiteUrl: string | null;
    makerName: string | null;
    makerHeadline: string | null;
    makerUsername: string | null;
}

/**
 * Build the lead contact block for one launch.
 * Never throws, never filters — a launch with nothing found gets a
 * lead object with null fields and `leadFound: false`.
 */
export async function collectLeadDetails(
    client: PhClient,
    input: LaunchLeadInput,
): Promise<LeadContact> {
    const makerProfileUrl = input.makerUsername
        ? `https://www.producthunt.com/@${input.makerUsername}`
        : null;

    const lead: LeadContact = {
        makerName: input.makerName,
        makerHeadline: input.makerHeadline,
        makerUsername: input.makerUsername,
        makerProfileUrl,
        email: null,
        phone: null,
        socials: emptySocials(),
        websiteUrl: input.websiteUrl,
        leadFound: false,
    };

    if (input.websiteUrl) {
        try {
            const contacts = await collectWebsiteContacts(client, input.websiteUrl);
            lead.email = contacts.emails[0] ?? null;
            lead.phone = contacts.phones[0] ?? null;
            lead.socials = contacts.socials;
        } catch {
            // Best-effort — lead details stay null.
        }
    }

    lead.leadFound = Boolean(lead.email || lead.phone || Object.values(lead.socials).some(Boolean));
    return lead;
}
