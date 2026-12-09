/**
 * Contact extraction from an agent's or agency's own website.
 * Used to fill in email addresses and social profiles for a lead.
 */

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'redfin.com', 'zillow.com', 'trulia.com', 'realtor.com',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com', 'akamaihub.com',
    'protection.outlook.com',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
    'postmaster', 'user', 'username', 'youremail', 'email',
    'test', 'admin', 'abuse', 'billing', 'privacy',
];

function isUsableEmail(email: string): boolean {
    const lower = email.trim().toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((part) => local.includes(part))) return false;
    if (BLOCKED_EMAIL_DOMAINS.some((blocked) => domain.endsWith(blocked))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(lower)) return false;
    return true;
}

/** Absolute URL for a link, or `null` when it cannot be resolved. */
export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    let url = rawUrl.trim();

    if (/^\/\//.test(url)) url = `https:${url}`;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

    try {
        const parsed = new URL(url);
        if (!parsed.hostname.includes('.')) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

/** Collects usable email addresses from a page. */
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

    return [...found];
}

// ---------------------------------------------------------------------------
// Phone
// ---------------------------------------------------------------------------

const PHONE_PATTERN = /(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g;

function isValidUsPhone(raw: string): boolean {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('1')) return true;
    return digits.length === 10;
}

function formatUsPhone(digits: string): string {
    const local = digits.length === 11 ? digits.slice(1) : digits;
    return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
}

/** Collects phone numbers from a page, preferring clickable ones. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const raw = decodeURIComponent(match[1]).replace(/[^\d+().\s-]/g, '').trim();
        if (isValidUsPhone(raw)) found.add(formatUsPhone(raw));
    }

    for (const match of html.matchAll(PHONE_PATTERN)) {
        const raw = match[0].replace(/[^\d+().\s-]/g, '').trim();
        if (isValidUsPhone(raw)) found.add(formatUsPhone(raw));
    }

    return [...found].slice(0, 5);
}

// ---------------------------------------------------------------------------
// Social profiles
// ---------------------------------------------------------------------------

const SOCIAL_PATTERNS: Record<string, RegExp> = {
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/[^"'\s<>]+/i,
    twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^"'\s<>]+/i,
    linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[^"'\s<>]+/i,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^"'\s<>]+/i,
};

/** Collects social profiles from a page. */
export function extractSocialMediaFromHtml(html: string): Record<string, string | null> {
    const socials: Record<string, string | null> = {
        facebook: null,
        twitter: null,
        linkedin: null,
        instagram: null,
    };

    for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
        const match = html.match(pattern);
        if (match) socials[platform] = match[0].replace(/["'<>]+$/, '').replace(/\)$/, '');
    }

    return socials;
}

// ---------------------------------------------------------------------------
// Combined
// ---------------------------------------------------------------------------

export interface WebsiteContactResult {
    emails: string[];
    phones: string[];
    socialMedia: Record<string, string | null>;
}

/** Everything worth keeping from one page. */
export function extractContactsFromHtml(html: string): WebsiteContactResult {
    return {
        emails: extractEmailsFromHtml(html),
        phones: extractPhonesFromHtml(html),
        socialMedia: extractSocialMediaFromHtml(html),
    };
}

function hasAnything(result: WebsiteContactResult): boolean {
    return (
        result.emails.length > 0 ||
        result.phones.length > 0 ||
        Object.values(result.socialMedia).some(Boolean)
    );
}

/** Links on the page that point at more contact information. */
function candidateLinks(html: string, baseUrl: string): string[] {
    const origin = new URL(baseUrl).origin;
    const matches: string[] = [];

    for (const match of html.matchAll(/href=["']([^"']+)["']/gi)) {
        const href = match[1];
        if (!/contact|about|team|agent/i.test(href)) continue;
        try {
            const resolved = new URL(href, baseUrl);
            if (resolved.origin !== origin) continue;
            if (!matches.includes(resolved.toString())) matches.push(resolved.toString());
        } catch {
            /* ignore links that cannot be resolved */
        }
    }

    return matches;
}

export interface CrawlOptions {
    /** How many extra contact links to follow (default 3). */
    maxCandidates?: number;
}

/**
 * Visits a lead's own website and returns the contact details found there.
 * Homepage first; when it carries no email the most promising contact links are
 * followed. Best-effort: a failure simply returns whatever was already found.
 */
export async function crawlSiteForContacts(
    fetchHtml: (url: string) => Promise<string | null>,
    websiteUrl: string,
    options: CrawlOptions = {},
): Promise<WebsiteContactResult> {
    const empty: WebsiteContactResult = {
        emails: [],
        phones: [],
        socialMedia: { facebook: null, twitter: null, linkedin: null, instagram: null },
    };

    const homepage = await fetchHtml(websiteUrl);
    if (!homepage) return empty;

    const result = extractContactsFromHtml(homepage);
    if (result.emails.length > 0 && Object.values(result.socialMedia).some(Boolean)) return result;

    const candidates = candidateLinks(homepage, websiteUrl).slice(0, options.maxCandidates ?? 3);
    if (!candidates.length) return result;

    const pages = await Promise.all(
        candidates.map(async (url) => {
            try {
                const html = await fetchHtml(url);
                return html ? extractContactsFromHtml(html) : null;
            } catch {
                return null;
            }
        }),
    );

    for (const page of pages) {
        if (!page || !hasAnything(page)) continue;
        for (const email of page.emails) {
            if (!result.emails.includes(email)) result.emails.push(email);
        }
        for (const phone of page.phones) {
            if (!result.phones.includes(phone)) result.phones.push(phone);
        }
        for (const [key, value] of Object.entries(page.socialMedia)) {
            if (value && !result.socialMedia[key]) result.socialMedia[key] = value;
        }
    }

    return result;
}

