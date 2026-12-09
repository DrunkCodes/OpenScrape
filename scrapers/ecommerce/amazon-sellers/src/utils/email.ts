const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com',
    'domain.com',
    'yourdomain.com',
    'yoursite.com',
    'email.com',
    'sentry.io',
    'wixpress.com',
    'wix.com',
    'schema.org',
    'squarespace.com',
    'shopify.com',
    'myshopify.com',
    'godaddy.com',
    'wordpress.com',
    'cloudflare',
    'google.com',
    'googlemail.com',
    'googleusercontent.com',
    'gstatic.com',
    'youtube.com',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'x.com',
    'tiktok.com',
    'amazon.com',
    'amazon.de',
    'amazon.co.uk',
    'amazon.ca',
    'amazon.fr',
    'amazon.it',
    'amazon.es',
    'amazon.com.au',
    'amazon.in',
    'amazon.co.jp',
    'amzn.com',
    'apple.com',
    'microsoft.com',
    'adobe.com',
];

const BLOCKED_LOCAL_PARTS = [
    'noreply',
    'no-reply',
    'no_reply',
    'donotreply',
    'do-not-reply',
    'mailer-daemon',
    'postmaster',
    'abuse',
    'webmaster@',
    'youremail',
    'your-email',
    'email@example',
    'name@example',
    'john.doe',
    'jane.doe',
];

const BLOCKED_SUFFIXES = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.css', '.js'];

export function normalizeEmailCandidate(raw: string): string {
    let email = raw.trim().toLowerCase();
    try {
        email = decodeURIComponent(email);
    } catch {
        /* keep raw */
    }
    // Strip common obfuscations: "name (at) domain (dot) com"
    email = email.replace(/\s*\(at\)\s*/i, '@').replace(/\s*\(dot\)\s*/gi, '.');
    return email.replace(/^[\s%20]+/, '');
}

function isUsableEmail(email: string): boolean {
    const lower = email;
    const [local, domain] = lower.split('@');
    if (!local || !domain || !domain.includes('.')) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => lower.includes(part))) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((frag) => domain.includes(frag))) return false;
    if (BLOCKED_SUFFIXES.some((suffix) => lower.endsWith(suffix))) return false;
    if (local.length < 2 || local.length > 64) return false;
    return true;
}

export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = normalizeEmailCandidate(match[1]);
        if (isUsableEmail(email)) found.add(email);
    }

    // Cloudflare-protected emails: data-cfemail="hex"
    for (const match of html.matchAll(/data-cfemail=["']([0-9a-f]+)["']/gi)) {
        const email = decodeCloudflareEmail(match[1]);
        if (email && isUsableEmail(email)) found.add(email);
    }

    for (const match of html.match(EMAIL_PATTERN) ?? []) {
        const email = normalizeEmailCandidate(match);
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

function decodeCloudflareEmail(hex: string): string | null {
    try {
        const key = parseInt(hex.slice(0, 2), 16);
        let out = '';
        for (let i = 2; i < hex.length; i += 2) {
            out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
        }
        return out;
    } catch {
        return null;
    }
}

export function mergeEmails(...lists: Array<string[] | undefined>): string[] {
    const merged = new Set<string>();
    for (const list of lists) {
        for (const email of list ?? []) merged.add(email);
    }
    return [...merged];
}
