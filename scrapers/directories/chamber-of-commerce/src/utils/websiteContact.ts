/**
 * Contact extraction from a business's own website for lead enrichment.
 * US conventions: real business mailboxes (info@, contact@, office@) are kept,
 * while junk senders and platform domains are dropped; phone validation follows
 * the North American numbering plan.
 */

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'example.org', 'example.net', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org', 'w3.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'chamberofcommerce.com', 'yell.com', 'yellowpages.com', 'manta.com',
    'squarespace.com', 'wix.com', 'weebly.com', 'shopify.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net', 'hubspot.com',
    'cloudflare.com', 'protection.outlook.com',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
    'postmaster', 'user', 'username', 'youremail', 'email',
    'name', 'test', 'feedback', 'abuse', 'billing', 'privacy',
    'example', 'sentry', 'cloudflare',
];

/** Normalize a website URL to an absolute http(s) URL. */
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
        if (!/^https?:$/.test(parsed.protocol)) return null;
        if (!parsed.hostname.includes('.')) return null;
        if (/chamberofcommerce\.com$/i.test(parsed.hostname)) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function isUsableEmail(email: string): boolean {
    const lower = email.trim().toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}+`))) {
        return false;
    }
    if (BLOCKED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg|css|js)$/i.test(lower)) return false;
    if (domain.length < 4) return false;
    return true;
}

/** Extract valid contact emails from a page. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Priority 1: mailto: links — the site's own published mailbox.
    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = decodeURIComponent(match[1]).trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    // Priority 2: emails in text.
    for (const match of html.matchAll(EMAIL_REGEX)) {
        const email = match[0].trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found].slice(0, 5);
}

// ---------------------------------------------------------------------------
// Phone extraction (North American numbering plan)
// ---------------------------------------------------------------------------

const US_PHONE_REGEX =
    /(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g;

/** Validate a NANP number: 10 digits with a 2–9 area code and exchange. */
function isValidUsPhone(raw: string): boolean {
    const digits = raw.replace(/\D/g, '');
    const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (national.length !== 10) return false;
    if (!/^[2-9]/.test(national.slice(0, 1))) return false;
    if (!/^[2-9]/.test(national.slice(3, 4))) return false;
    return true;
}

/** Normalize to the local display form, e.g. (323) 728-7222. */
function normalizeUsPhone(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
}

/** Extract phone numbers from a page, preferentially from call links. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Priority 1: tel: links — the business's own published number.
    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const rawPhone = decodeURIComponent(match[1]);
        if (isValidUsPhone(rawPhone)) found.add(normalizeUsPhone(rawPhone));
    }
    if (found.size) return [...found].slice(0, 5);

    // Priority 2: visible numbers, only when no call link exists.
    for (const match of html.matchAll(US_PHONE_REGEX)) {
        const rawPhone = match[0];
        if (isValidUsPhone(rawPhone)) found.add(normalizeUsPhone(rawPhone));
    }

    return [...found].slice(0, 5);
}

/** Normalize a single US number found on a listing (keeps the site's form when it is not parseable). */
export function normalizeUsPhoneValue(raw: string | null | undefined): string | null {
    if (!raw?.trim()) return null;
    const trimmed = raw.trim();
    if (!isValidUsPhone(trimmed)) return trimmed;
    return normalizeUsPhone(trimmed);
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

/** Extract social profiles from a page. */
export function extractSocialMediaFromHtml(html: string): Record<string, string | null> {
    const socials: Record<string, string | null> = {
        facebook: null,
        twitter: null,
        linkedin: null,
        instagram: null,
        youtube: null,
        tiktok: null,
        pinterest: null,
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
// Full contact extraction
// ---------------------------------------------------------------------------

export interface WebsiteContactResult {
    emails: string[];
    phones: string[];
    socials: Record<string, string | null>;
}

/** Extract all contact details from one page. */
export function extractContactsFromHtml(html: string): WebsiteContactResult {
    return {
        emails: extractEmailsFromHtml(html),
        phones: extractPhonesFromHtml(html),
        socials: extractSocialMediaFromHtml(html),
    };
}

/** Pages most likely to carry contact details, tried in order. */
export function contactPagePaths(): string[] {
    return ['/contact', '/contact-us', '/about', '/about-us', '/locations', '/team'];
}

/** Merge contact details from several pages, deduplicated. */
export function mergeContacts(...sources: WebsiteContactResult[]): WebsiteContactResult {
    const emails = new Set<string>();
    const phones = new Set<string>();
    const socials: Record<string, string | null> = {
        facebook: null,
        twitter: null,
        linkedin: null,
        instagram: null,
        youtube: null,
        tiktok: null,
        pinterest: null,
    };

    for (const src of sources) {
        for (const email of src.emails) emails.add(email);
        for (const phone of src.phones) phones.add(phone);
        for (const [key, value] of Object.entries(src.socials)) {
            if (value && !socials[key]) socials[key] = value;
        }
    }

    return { emails: [...emails].slice(0, 5), phones: [...phones].slice(0, 5), socials };
}
