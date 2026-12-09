/**
 * Contact extraction from a business's own pages for lead enrichment.
 * Adapted from the proven LeadzKit contact extractor with UK number handling.
 */
import { normalizeUkPhone } from './parse.js';

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'checkatrade.com', 'checkatrade.co.uk', 'trustatrader.com', 'bark.com',
    'ratedpeople.com', 'mybuilder.com', 'yell.com', 'thomsonlocal.com',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com', 'protection.outlook.com',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
    'postmaster', 'user', 'username', 'youremail', 'email',
    'name', 'test', 'feedback', 'abuse', 'billing', 'privacy',
    'example', 'sentry',
];

/** Normalize a pasted or found link to an absolute address. */
export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    let url = rawUrl.trim();

    if (url.startsWith('/url?q=')) {
        try {
            const parsed = new URL(`https://www.google.com${url}`);
            const target = parsed.searchParams.get('q');
            if (target) url = target;
        } catch {
            return null;
        }
    }

    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

    try {
        const parsed = new URL(url);
        if (parsed.hostname.includes('google.') || parsed.hostname.includes('goo.gl')) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function isUsableEmail(email: string): boolean {
    const lower = email.trim().toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}+`))) return false;
    if (BLOCKED_EMAIL_DOMAINS.some((d) => domain.endsWith(d))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(lower)) return false;
    return true;
}

/** Extract valid contact emails from a page. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = decodeURIComponent(match[1]).trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    for (const match of html.matchAll(EMAIL_REGEX)) {
        const email = match[0].trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found].slice(0, 5);
}

/**
 * Extract UK phone numbers. Published call links are trusted first; visible
 * numbers are only considered when no call link exists, so page furniture can
 * never outvote a real contact number.
 */
export function extractPhonesFromHtml(html: string): string[] {
    const fromLinks = new Set<string>();
    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const phone = normalizeUkPhone(decodeURIComponent(match[1]));
        if (phone) fromLinks.add(phone);
    }
    if (fromLinks.size) return [...fromLinks].slice(0, 5);

    const fromText = new Set<string>();
    for (const match of html.matchAll(/(?:\+44|0044|\b0)\s?\d(?:[\s-]?\d){8,10}/g)) {
        const phone = normalizeUkPhone(match[0]);
        if (phone) fromText.add(phone);
    }
    return [...fromText].slice(0, 5);
}

const SOCIAL_PATTERNS: Record<string, RegExp> = {
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/[^"'\s<>]+/i,
    twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^"'\s<>]+/i,
    linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[^"'\s<>]+/i,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^"'\s<>]+/i,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:channel\/|user\/|c\/|@)?[^"'\s<>]+/i,
    tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@[^"'\s<>]+/i,
    pinterest: /https?:\/\/(?:www\.)?pinterest\.com\/[^"'\s<>]+/i,
};

/** Extract social profiles from a page. */
export function extractSocialMediaFromHtml(html: string): Record<string, string | null> {
    const socials: Record<string, string | null> = {
        facebook: null, twitter: null, linkedin: null,
        instagram: null, youtube: null, tiktok: null, pinterest: null,
    };

    for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
        const match = html.match(pattern);
        if (match) {
            socials[platform] = match[0].replace(/["'<>]+$/, '').replace(/\)$/, '');
        }
    }

    return socials;
}

export interface WebsiteContactResult {
    emails: string[];
    phones: string[];
    socialMedia: Record<string, string | null>;
}

/** Extract all contact details from a single page. */
export function extractContactsFromHtml(html: string): WebsiteContactResult {
    return {
        emails: extractEmailsFromHtml(html),
        phones: extractPhonesFromHtml(html),
        socialMedia: extractSocialMediaFromHtml(html),
    };
}

export { normalizeUkPhone } from './parse.js';

/** Merge contact details from multiple pages (deduplicated). */
export function mergeContacts(...sources: WebsiteContactResult[]): WebsiteContactResult {
    const emails = new Set<string>();
    const phones = new Set<string>();
    const socials: Record<string, string | null> = {
        facebook: null, twitter: null, linkedin: null,
        instagram: null, youtube: null, tiktok: null, pinterest: null,
    };

    for (const src of sources) {
        for (const e of src.emails) emails.add(e);
        for (const p of src.phones) phones.add(p);
        for (const [k, v] of Object.entries(src.socialMedia)) {
            if (v && !socials[k]) socials[k] = v;
        }
    }

    return { emails: [...emails], phones: [...phones], socialMedia: socials };
}
