/**
 * Contact extraction from a business's own website, used for lead enrichment.
 * Canadian mailbox and numbering conventions are kept (real business mailboxes
 * are valuable) while junk senders and platform domains are dropped.
 */

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'example.ca', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'yellowpages.ca', 'yp.ca', 'ypg.com', 'yellowpages.com',
    'squarespace.com', 'wix.com', 'weebly.com', 'shopify.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net', 'hubspot.com',
    'cloudflare.com', 'wordpress.com', 'gravatar.com',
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
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}+`))) {
        return false;
    }
    if (BLOCKED_EMAIL_DOMAINS.some((d) => domain.endsWith(d))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg|ico|css|js)$/i.test(lower)) return false;
    if (domain.length < 4) return false;
    return true;
}

/** Extract all valid emails from HTML, mailto links first. */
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

// ---------------------------------------------------------------------------
// Phone extraction (Canadian / North American numbering plan)
// ---------------------------------------------------------------------------

/** 10-digit NANP numbers, with optional +1, in common display formats. */
const NA_PHONE_REGEX =
    /(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g;

function normalizeNaPhone(raw: string): string | null {
    const digits = raw.replace(/\D/g, '');
    const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (national.length !== 10) return null;
    if (!/^[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(national)) return null;
    return `+1${national}`;
}

/** Extract phone numbers from HTML, tel: links first. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const phone = normalizeNaPhone(decodeURIComponent(match[1]));
        if (phone) found.add(phone);
    }

    for (const match of html.matchAll(NA_PHONE_REGEX)) {
        const phone = normalizeNaPhone(match[0]);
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

/** Merge contact results, keeping the first value seen for each social. */
export function mergeContacts(...results: WebsiteContactResult[]): WebsiteContactResult {
    const emails = new Set<string>();
    const phones = new Set<string>();
    const socials: Record<string, string | null> = {
        facebook: null, twitter: null, linkedin: null,
        instagram: null, youtube: null, tiktok: null, pinterest: null,
    };

    for (const result of results) {
        for (const email of result?.emails ?? []) emails.add(email);
        for (const phone of result?.phones ?? []) phones.add(phone);
        for (const [key, value] of Object.entries(result?.socials ?? {})) {
            if (value && !socials[key]) socials[key] = value;
        }
    }

    return { emails: [...emails].slice(0, 5), phones: [...phones].slice(0, 5), socials };
}

/**
 * Put mailboxes that belong to the business's own site first, so a platform or
 * host address found on the same page never outranks a real one. Nothing is
 * dropped — the order is what changes.
 */
export function rankEmailsByWebsite(emails: string[], website: string | null | undefined): string[] {
    let host = '';
    try {
        host = website ? new URL(website).hostname.replace(/^www\./i, '').toLowerCase() : '';
    } catch {
        host = '';
    }
    const labels = host.split('.').filter((label) => label.length > 2);
    const own = (email: string): boolean => {
        const domain = email.split('@')[1] ?? '';
        const root = domain.split('.')[0] ?? '';
        return Boolean(root) && labels.some((label) => label === root || label.includes(root) || root.includes(label));
    };
    return [...emails].sort((a, b) => Number(own(b)) - Number(own(a)));
}

/** Pages most likely to carry contact details, tried in order. */
export function contactPagePaths(): string[] {
    return ['/contact', '/contact-us', '/contactus', '/about', '/about-us', '/team'];
}
