/**
 * Lead-detail extraction from a company's public web presence.
 * Method ported from the proven company-enrichment workflow in the sibling
 * actors: site discovery via a public search engine, then contact extraction
 * from the site's homepage and contact pages (emails, phones, socials).
 * Never filter records on the result — details are additive only.
 */

import * as cheerio from 'cheerio';

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'example.co.uk', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'companieshouse.gov.uk', 'company-information.service.gov.uk',
    'opencorporates.com', 'endole.co.uk', 'duedil.com', 'companycheck.co.uk',
    'bizdb.co.uk', 'globaldatabase.com', 'zoominfo.com', 'crunchbase.com',
    'find-and-update.company-information.service.gov.uk',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com', 'akamaihub.com',
    'protection.outlook.com', 'delineasystems.com',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
    'postmaster', 'user', 'username', 'youremail', 'email',
    'name', 'test', 'yourname',
];

const BLOCKED_EMAIL_FULL = [
    'your@email.com', 'you@example.com', 'name@company.com',
    'email@example.com', 'john.doe@example.com', 'jane.doe@example.com',
];

/** Normalize a URL to a proper absolute URL. */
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
        if (parsed.hostname.includes('duckduckgo.com')) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function isUsableEmail(email: string): boolean {
    const lower = email.trim().toLowerCase();
    if (BLOCKED_EMAIL_FULL.includes(lower)) return false;
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((part) => local.includes(part))) return false;
    if (BLOCKED_EMAIL_DOMAINS.some((blocked) => domain.endsWith(blocked))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(lower)) return false;
    return true;
}

/**
 * Decode numeric HTML entities and inline script escapes so obfuscated emails
 * are readable (`&#x3e;help@…` and `\u003ehelp@…` both become `help@…`).
 */
function decodeHtmlEntities(html: string): string {
    const named: Record<string, string> = {
        amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    };
    return html
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number.parseInt(dec, 10)))
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
        .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
        .replace(/&([a-z]+);/gi, (match, name) => named[String(name).toLowerCase()] ?? match);
}

/** Extract usable emails from a page (links and visible text). */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();
    const text = decodeHtmlEntities(html);

    for (const match of text.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = decodeURIComponent(match[1]).trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    for (const match of text.matchAll(EMAIL_REGEX)) {
        const email = match[0].trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

/** Extract usable emails from already-visible text only. */
export function extractEmailsFromText(text: string): string[] {
    const found = new Set<string>();
    for (const match of decodeHtmlEntities(text).matchAll(EMAIL_REGEX)) {
        const email = match[0].trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }
    return [...found];
}

/** Explicit call links — the highest-confidence phone signal on a page. */
export function extractTelLinks(html: string): string[] {
    const found = new Set<string>();
    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const phone = normalizeUkPhone(decodeURIComponent(match[1]));
        if (phone) found.add(phone);
    }
    return [...found];
}

// ---------------------------------------------------------------------------
// Phone extraction (UK-focused)
// ---------------------------------------------------------------------------

// UK numbers always start with a national 0, +44, or 0044 — and must be a
// standalone token so digits inside longer identifiers are never picked up.
const PHONE_CANDIDATE = /(?<![\d])(?:\+44|0044|0)[\d\s().-]{7,15}\d(?![\d])/g;

/** Normalize a UK number to a readable national / international form. */
function normalizeUkPhone(raw: string): string | null {
    let digits = raw.replace(/[^\d+]/g, '');
    if (digits.startsWith('+44')) digits = `0${digits.slice(3)}`;
    else if (digits.startsWith('0044')) digits = `0${digits.slice(4)}`;
    else if (digits.startsWith('44') && digits.length > 11) digits = `0${digits.slice(2)}`;

    if (!/^0\d{9,10}$/.test(digits)) return null;

    // Group as 0xx(x) xxx(x) xxxx for readability.
    const rest = digits.slice(1);
    if (rest.length === 10) {
        return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
    }
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}

/** Extract phone numbers from a page, preferring explicit call links. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>(extractTelLinks(html));
    for (const match of html.matchAll(PHONE_CANDIDATE)) {
        const phone = normalizeUkPhone(match[0]);
        if (phone) found.add(phone);
    }
    return [...found].slice(0, 5);
}

/** Extract phone numbers from already-visible text only. */
export function extractPhonesFromText(text: string): string[] {
    const found = new Set<string>();
    for (const match of text.matchAll(PHONE_CANDIDATE)) {
        const phone = normalizeUkPhone(match[0]);
        if (phone) found.add(phone);
    }
    return [...found].slice(0, 5);
}

// ---------------------------------------------------------------------------
// Social media extraction
// ---------------------------------------------------------------------------

const SOCIAL_PATTERNS: Record<string, RegExp> = {
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/[^"'\s<>]+/i,
    twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^"'\s<>]+/i,
    linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[^"'\s<>]+/i,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^"'\s<>]+/i,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:channel\/|user\/|c\/|@)?[^"'\s<>]+/i,
    tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@[^"'\s<>]+/i,
    pinterest: /https?:\/\/(?:www\.)?pinterest\.com\/[^"'\s<>]+/i,
};

/** Extract social profile links from a page. */
export function extractSocialMediaFromHtml(html: string): Record<string, string | null> {
    const socials: Record<string, string | null> = {
        facebook: null, twitter: null, linkedin: null,
        instagram: null, youtube: null, tiktok: null, pinterest: null,
    };

    for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
        const match = html.match(pattern);
        if (match) socials[platform] = match[0].replace(/["'<>]+$/, '').replace(/\)$/, '');
    }

    return socials;
}

// ---------------------------------------------------------------------------
// Full contact extraction
// ---------------------------------------------------------------------------

export interface WebsiteContactResult {
    emails: string[];
    phones: string[];
    socialMedia: Record<string, string | null>;
}

/**
 * Reduce a page to what a visitor actually sees: scripts, styles, comments, and
 * inline vector artwork are dropped, and text is read without attributes — so
 * digits from bundled code or path data are never mistaken for a phone number.
 */
/** Visible text only — no scripts, styles, comments, or inline vector artwork. */
export function visibleText(html: string): string {
    return visibleView(html).text;
}

function visibleView(html: string): { text: string; markup: string } {
    const $ = cheerio.load(html);
    const title = $('head title').first().text();
    $('script, style, noscript, svg, template, iframe').remove();
    const text = `${title} ${$('body').text()}`.replace(/\s+/g, ' ');
    return { text, markup: $.html() };
}

/**
 * Extract all contact info from a single page.
 *
 * Emails are read from the page as delivered (many sites publish their address
 * inside embedded page data rather than as a link) plus the visible text.
 * Phone numbers come from visible text and explicit `tel:` links only, so digit
 * sequences from bundled code or vector artwork are never mistaken for a number.
 */
export function extractContactsFromHtml(html: string): WebsiteContactResult {
    const { text, markup } = visibleView(html);

    const emails = new Set<string>([
        ...extractEmailsFromText(text),
        ...extractEmailsFromHtml(html),
    ]);
    const phones = new Set<string>([
        ...extractTelLinks(markup),
        ...extractPhonesFromText(text),
    ]);

    return {
        emails: [...emails],
        phones: [...phones].slice(0, 5),
        socialMedia: extractSocialMediaFromHtml(markup),
    };
}

/** Merge contacts from multiple sources (deduplicates). */
export function mergeContacts(...sources: WebsiteContactResult[]): WebsiteContactResult {
    const emails = new Set<string>();
    const phones = new Set<string>();
    const socials: Record<string, string | null> = {
        facebook: null, twitter: null, linkedin: null,
        instagram: null, youtube: null, tiktok: null, pinterest: null,
    };

    for (const source of sources) {
        for (const email of source.emails) emails.add(email);
        for (const phone of source.phones) phones.add(phone);
        for (const [key, value] of Object.entries(source.socialMedia)) {
            if (value && !socials[key]) socials[key] = value;
        }
    }

    return { emails: [...emails], phones: [...phones], socialMedia: socials };
}
