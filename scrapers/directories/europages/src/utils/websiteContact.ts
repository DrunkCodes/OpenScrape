/**
 * Contact extraction from a company's own website, used for lead enrichment.
 * European numbering conventions are handled (country codes, both the `+` and
 * `00` international prefixes) while junk senders, platform domains and
 * image/CSS artifacts are dropped.
 */

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'example.org', 'domain.com', 'yourdomain.com', 'email.com',
    'sentry.io', 'wixpress.com', 'schema.org', 'sentry-next.wixpress.com',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'europages.com', 'europages.co.uk', 'visable.com',
    'squarespace.com', 'wix.com', 'weebly.com', 'shopify.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net', 'hubspot.com',
    'cloudflare.com', 'wordpress.com', 'wordpress.org', 'gravatar.com',
    'bootstrapcdn.com', 'jquery.com', 'googlemail.com',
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
    if (BLOCKED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg|ico|css|js|woff2?)$/i.test(lower)) return false;
    if (domain.length < 4) return false;
    if (/\d{6,}/.test(local)) return false;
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
// Phone extraction (international, Europe-first)
// ---------------------------------------------------------------------------

/**
 * `+49 30 1234 5678`, `00 33 1 23 45 67 89`, `+43 (0) 1 234 5678`.
 * A number without an international prefix cannot be converted to a reachable
 * international number, so national-format-only numbers are not emitted.
 */
const INTERNATIONAL_PHONE_REGEX = /(?:\+|00)\s?\(?\d{1,4}\)?[\d\s().\u00a0-]{5,18}\d/g;

/** Keep a number only when it looks like a real, reachable phone number. */
function normalizePhone(raw: string): string | null {
    const value = String(raw ?? '').replace(/\u00a0/g, ' ');
    const digits = value.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return null;
    // `00` is the international prefix in most of Europe.
    const national = digits.startsWith('00') ? digits.slice(2) : digits;
    if (national.length < 8 || national.length > 15) return null;
    // Reject runs that are clearly not phone numbers (years, ids, prices).
    if (/^(19|20)\d{2}$/.test(national)) return null;
    return `+${national}`;
}

/** Extract phone numbers from HTML, tel: links first. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const phone = normalizePhone(decodeURIComponent(match[1]));
        if (phone) found.add(phone);
    }

    for (const match of html.matchAll(INTERNATIONAL_PHONE_REGEX)) {
        const phone = normalizePhone(match[0]);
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
    linkedin: /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|company)\/[^"'\s<>]+/i,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^"'\s<>]+/i,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:channel\/|user\/|c\/|@)?[^"'\s<>]+/i,
    tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@[^"'\s<>]+/i,
    pinterest: /https?:\/\/(?:www\.)?pinterest\.[a-z.]+\/[^"'\s<>]+/i,
};

const SOCIAL_NOISE = /(?:share|sharer|intent|plugins|widgets|login|signup|privacy|terms)/i;

/** Extract social media URLs from HTML. */
export function extractSocialMediaFromHtml(html: string): Record<string, string | null> {
    const socials: Record<string, string | null> = {
        facebook: null, twitter: null, linkedin: null,
        instagram: null, youtube: null, tiktok: null, pinterest: null,
    };

    for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
        const match = html.match(pattern);
        if (!match) continue;
        const url = match[0].replace(/["'<>]+$/, '').replace(/[),.]+$/, '');
        if (SOCIAL_NOISE.test(url)) continue;
        socials[platform] = url;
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

/** Pages most likely to carry contact details, tried in order. */
export function contactPagePaths(): string[] {
    return ['/contact', '/contact-us', '/contactus', '/about', '/about-us', '/impressum', '/kontakt', '/team'];
}
