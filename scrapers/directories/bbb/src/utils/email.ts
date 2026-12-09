/** Email discovery helpers for business websites. */

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com',
    'example.org',
    'domain.com',
    'yourdomain.com',
    'sentry.io',
    'wixpress.com',
    'schema.org',
    'w3.org',
    'sentry-next.wixpress.com',
    'google.com',
    'googleusercontent.com',
    'gstatic.com',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'x.com',
    'youtube.com',
    'tiktok.com',
    'cloudflare.com',
    'cloudflare.net',
];

const BLOCKED_LOCAL_PARTS = [
    'noreply',
    'no-reply',
    'donotreply',
    'mailer-daemon',
    'postmaster',
    'user',
    'username',
    'youremail',
    'name',
    'email',
    'test',
];

const BLOCKED_SITE_HOSTS = [
    'facebook.com',
    'instagram.com',
    'linkedin.com',
    'twitter.com',
    'x.com',
    'youtube.com',
    'tiktok.com',
    'bbb.org',
    'google.com',
    'goo.gl',
    'linktr.ee',
    'yelp.com',
];

function decodeEntities(value: string): string {
    return value
        .replace(/&#0*64;/g, '@')
        .replace(/&#0*46;/g, '.')
        .replace(/&commat;/gi, '@')
        .replace(/&period;/gi, '.')
        .replace(/%40/gi, '@');
}

function normalizeCandidate(raw: string): string {
    let value = raw;
    try {
        value = decodeURIComponent(value);
    } catch {
        /* keep raw when the value is not valid percent-encoding */
    }
    let email = decodeEntities(value).trim().toLowerCase();
    email = email.replace(/^[\s.,;:'"<>()]+|[\s.,;:'"<>()]+$/g, '');
    return email;
}

function isUsableEmail(email: string): boolean {
    const [local, domain] = email.split('@');
    if (!local || !domain) return false;
    if (!/^[a-z0-9._%+-]+$/.test(local)) return false;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => local === part || local.startsWith(`${part}.`) || local.startsWith(`${part}-`))) {
        return false;
    }
    if (BLOCKED_EMAIL_FRAGMENTS.some((fragment) => domain === fragment || domain.endsWith(`.${fragment}`))) {
        return false;
    }
    if (/\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(email)) return false;
    if (local.length > 64 || domain.length > 190) return false;
    return true;
}

/** Extract usable email addresses from an HTML document. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = normalizeCandidate(match[1]);
        if (isUsableEmail(email)) found.add(email);
    }

    for (const match of html.match(EMAIL_PATTERN) ?? []) {
        const email = normalizeCandidate(match);
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

/** Merge existing emails with newly discovered ones; existing values are preserved as-is. */
export function mergeFoundEmails(existing: string[], discovered: string[]): string[] {
    const merged = new Set<string>();
    for (const email of existing) {
        if (email?.trim()) merged.add(email.trim());
    }
    for (const email of discovered) {
        const normalized = normalizeCandidate(email);
        if (isUsableEmail(normalized)) merged.add(normalized);
    }
    return [...merged];
}

/** Normalize a website URL; null for social/aggregator pages and invalid values. */
export function normalizeWebsiteUrl(raw: string | null | undefined): string | null {
    if (!raw?.trim()) return null;
    let url = raw.trim();

    if (url.startsWith('/')) url = `https:${url}`;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
        if (!host.includes('.')) return null;
        if (BLOCKED_SITE_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}
