/**
 * Contact extraction from business websites for lead details.
 * Adapted from the proven Homeadvisor pattern for French businesses:
 * French mailbox conventions (contact@, info@, commercial@) are kept — they
 * are real, valuable business mailboxes — while junk senders and platform
 * domains are dropped. Phone validation follows the French numbering plan.
 */

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'example.fr', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'pagesjaunes.fr', 'solocal.com', 'sfr.fr',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com', 'ovh.com', 'ovh.net',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
    'postmaster', 'user', 'username', 'youremail',
    'name', 'test', 'abuse', 'billing', 'privacy',
    'cloudflare', 'wordpress', 'wixpress',
];

/** Normalize a website URL to an absolute http(s) URL. */
export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    let url = rawUrl.trim();
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
        const parsed = new URL(url);
        if (!/^https?:$/.test(parsed.protocol)) return null;
        if (!parsed.hostname.includes('.')) return null;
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
    if (domain.length < 4) return false;
    return true;
}

/** Extract all valid emails from HTML. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Priority 1: mailto: links
    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = decodeURIComponent(match[1]).trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    // Priority 2: emails in text
    for (const match of html.matchAll(EMAIL_REGEX)) {
        const email = match[0].trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found].slice(0, 5);
}

// ---------------------------------------------------------------------------
// Phone extraction (French numbering plan)
// ---------------------------------------------------------------------------

/** E.164-ish and French display formats: +33..., 01 23 45 67 89, 09. */
const FRENCH_PHONE_REGEX = /(?:\+33[\s.-]?)?[0]?(?:1|2|3|4|5|6|7|8|9)[\s.-]?\d{2}[\s.-]?\d{2}[\s.-]?\d{2}[\s.-]?\d{2}/g;

/** Validate a French phone number (mobiles/landlines: leading 0, then 1–9). */
function isValidFrenchPhone(raw: string): boolean {
    const digits = raw.replace(/\D/g, '');
    // 10 digits starting with 0 (national), or 11 starting with 33 (international)
    if (digits.length === 10 && digits.startsWith('0') && /^[1-9]/.test(digits.slice(1))) return true;
    if (digits.length === 11 && digits.startsWith('33') && /^[1-9]/.test(digits.slice(2))) return true;
    return false;
}

/** Normalize to the international display form. */
function normalizeFrenchPhone(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('33')) {
        const rest = digits.slice(2);
        return `+33 ${rest.slice(0, 1)} ${rest.slice(1, 3)} ${rest.slice(3, 5)} ${rest.slice(5, 7)} ${rest.slice(7, 9)}`;
    }
    if (digits.length === 10 && digits.startsWith('0')) {
        return `+33 ${digits.slice(1, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8)}`;
    }
    return raw;
}

/** Extract phone numbers from HTML, preferentially from tel: links. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Priority 1: tel: links
    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const phone = decodeURIComponent(match[1]).replace(/[^\d+]/g, '').trim();
        if (phone && isValidFrenchPhone(phone)) found.add(normalizeFrenchPhone(phone));
    }

    // Priority 2: phone patterns in text
    for (const match of html.matchAll(FRENCH_PHONE_REGEX)) {
        const phone = match[0].trim();
        if (isValidFrenchPhone(phone)) found.add(normalizeFrenchPhone(phone));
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

/** Extract social media URLs from HTML. */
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

// ---------------------------------------------------------------------------
// Full contact extraction from HTML
// ---------------------------------------------------------------------------

export interface WebsiteContactResult {
    emails: string[];
    phones: string[];
    socials: Record<string, string | null>;
}

/** Extract all contact info from a single HTML page. */
export function extractContactsFromHtml(html: string): WebsiteContactResult {
    return {
        emails: extractEmailsFromHtml(html),
        phones: extractPhonesFromHtml(html),
        socials: extractSocialMediaFromHtml(html),
    };
}

/** Pages most likely to carry contact details, tried in order. */
export function contactPagePaths(): string[] {
    return ['/contact', '/contact-us', '/nous-contacter', '/contactez-nous', '/mentions-legales', '/about', '/a-propos'];
}
