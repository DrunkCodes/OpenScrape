/**
 * Contact extraction from business websites for lead details.
 * Ported from the proven LeadzKit Zillow implementation (websiteContact.ts).
 */

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'angi.com', 'homeadvisor.com',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com', 'akamaihub.com',
    'protection.outlook.com', 'delineasystems.com',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
    'postmaster', 'user', 'username', 'youremail', 'email',
    'name', 'test', 'admin', 'info', 'support', 'help',
    'feedback', 'abuse', 'billing', 'privacy',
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
// Phone extraction
// ---------------------------------------------------------------------------

const PHONE_PATTERNS = [
    // US formats: (555) 123-4567, 555-123-4567, 555.123.4567
    /(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,
];

/** Validate a US phone number (NANP: area code and exchange start 2-9). */
function isValidPhone(raw: string): boolean {
    const digits = raw.replace(/[^\d]/g, '');
    if (digits.length === 11 && digits.startsWith('1')) {
        return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits.slice(1));
    }
    if (digits.length === 10) return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits);
    return false;
}

/** Normalize phone to standard format. */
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

/** Extract phone numbers from HTML, preferentially from tel: links. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Priority 1: tel: links (most reliable)
    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const phone = decodeURIComponent(match[1]).replace(/[^\d+\-().\s]/g, '').trim();
        if (isValidPhone(phone)) found.add(normalizePhone(phone));
    }

    // Priority 2: phone patterns in text (only if valid)
    for (const pattern of PHONE_PATTERNS) {
        for (const match of html.matchAll(pattern)) {
            const phone = match[0].replace(/[^\d+\-().\s]/g, '').trim();
            if (isValidPhone(phone)) found.add(normalizePhone(phone));
        }
    }

    // Cap at 5 phone numbers to avoid junk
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
            // Clean trailing HTML artifacts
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
    socialMedia: Record<string, string | null>;
}

/** Extract all contact info from a single HTML page. */
export function extractContactsFromHtml(html: string): WebsiteContactResult {
    return {
        emails: extractEmailsFromHtml(html),
        phones: extractPhonesFromHtml(html),
        socialMedia: extractSocialMediaFromHtml(html),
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

    for (const src of sources) {
        for (const e of src.emails) emails.add(e);
        for (const p of src.phones) phones.add(p);
        for (const [k, v] of Object.entries(src.socialMedia)) {
            if (v && !socials[k]) socials[k] = v;
        }
    }

    return {
        emails: [...emails],
        phones: [...phones],
        socialMedia: socials,
    };
}
