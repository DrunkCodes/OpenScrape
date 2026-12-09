const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com',
    'domain.com',
    'yourdomain.com',
    'sentry.io',
    'wixpress.com',
    'schema.org',
    'google.com',
    'googleusercontent.com',
    'gstatic.com',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'youtube.com',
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
    'email',
    'name',
];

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

    if (url.startsWith('/')) {
        url = `https://www.google.com${url}`;
    }

    if (!/^https?:\/\//i.test(url)) {
        url = `https://${url}`;
    }

    try {
        const parsed = new URL(url);
        if (parsed.hostname.includes('google.') || parsed.hostname.includes('goo.gl')) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function normalizeEmailCandidate(raw: string): string {
    let email = decodeURIComponent(raw).trim().toLowerCase();
    email = email.replace(/^[\s%20]+/, '');
    return email;
}

function isUsableEmail(email: string): boolean {
    const lower = normalizeEmailCandidate(email);
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => local.includes(part))) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((frag) => domain.includes(frag))) return false;
    if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) {
        return false;
    }
    return true;
}

export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = normalizeEmailCandidate(match[1]);
        if (isUsableEmail(email)) found.add(email);
    }

    for (const match of html.match(EMAIL_PATTERN) ?? []) {
        const email = normalizeEmailCandidate(match);
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

export function mergeEmails(...lists: Array<string[] | undefined>): string[] {
    const merged = new Set<string>();
    for (const list of lists) {
        for (const email of list ?? []) merged.add(email);
    }
    return [...merged];
}