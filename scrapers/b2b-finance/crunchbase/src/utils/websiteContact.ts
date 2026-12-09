/**
 * Lead-detail extraction from a company's public web presence.
 * Method ported from the proven LeadzKit Zillow enrichment:
 * site discovery via a public search engine, then contact extraction
 * from the site's homepage and contact pages (emails, phones, socials).
 * Never filter records on the result — details are additive only.
 */

// ---------------------------------------------------------------------------
// Email extraction (ported from Zillow websiteContact.ts)
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'zillow.com', 'trulia.com', 'hotpads.com',
    'crunchbase.com', 'techcrunch.com',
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
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((p) => local.includes(p))) return false;
    if (BLOCKED_EMAIL_DOMAINS.some((d) => domain.endsWith(d))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(lower)) return false;
    return true;
}

/** Decode numeric + common named HTML entities so obfuscated emails are readable. */
function decodeHtmlEntities(html: string): string {
    const named: Record<string, string> = {
        amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    };
    return html
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number.parseInt(dec, 10)))
        .replace(/&([a-z]+);/gi, (m, name) => named[name.toLowerCase()] ?? m);
}

/** Extract all valid emails from HTML. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();
    const text = decodeHtmlEntities(html);

    // Priority 1: mailto: links
    for (const match of text.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = decodeURIComponent(match[1]).trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    // Priority 2: emails in text
    for (const match of text.matchAll(EMAIL_REGEX)) {
        const email = match[0].trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

// ---------------------------------------------------------------------------
// Phone extraction (ported from Zillow websiteContact.ts)
// ---------------------------------------------------------------------------

const PHONE_PATTERNS = [
    // US formats: (555) 123-4567, 555-123-4567, 555.123.4567
    /(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,
];

/** Validate a NANP phone number (valid area code + exchange, 10 digits). */
function isValidPhone(raw: string): boolean {
    const digits = raw.replace(/[^\d]/g, '');
    const d = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (d.length !== 10) return false;
    // NANP: area code and exchange cannot start with 0 or 1
    if (!/^[2-9]/.test(d[0])) return false;
    if (!/^[2-9]/.test(d[3])) return false;
    // Placeholder numbers: 555-5555 and the fictional 555-0100…0199 range
    if (d.slice(3, 6) === '555' && (d.slice(6) === '5555' || /^01\d\d$/.test(d.slice(6)))) return false;
    return true;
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
// Social media extraction (ported from Zillow websiteContact.ts)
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


