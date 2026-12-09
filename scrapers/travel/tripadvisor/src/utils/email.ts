/** Contact discovery helpers used to enrich business records. */
import { BASE_URL } from '../config/constants.js';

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
    'tripadvisor.com',
    'tacdn.com',
];

const BLOCKED_LOCAL_PARTS = ['noreply', 'no-reply', 'donotreply', 'mailer-daemon', 'postmaster', 'user', 'username', 'youremail'];

const BLOCKED_HOSTS = [
    'tripadvisor',
    'tacdn',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'google.com',
    'gstatic.com',
    'googleusercontent.com',
];

/** Longest address we will ever assemble (`local@domain`). */
const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const MAX_LABEL_LENGTH = 63;

function isLocalChar(char: string): boolean {
    return (
        (char >= 'a' && char <= 'z') ||
        (char >= 'A' && char <= 'Z') ||
        (char >= '0' && char <= '9') ||
        char === '.' ||
        char === '_' ||
        char === '%' ||
        char === '+' ||
        char === '-'
    );
}

function isDomainChar(char: string): boolean {
    return (
        (char >= 'a' && char <= 'z') ||
        (char >= 'A' && char <= 'Z') ||
        (char >= '0' && char <= '9') ||
        char === '.' ||
        char === '-'
    );
}

function isAlpha(char: string): boolean {
    return (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');
}

function isUsableEmail(email: string): boolean {
    const lower = email.toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (local.length > MAX_LOCAL_LENGTH || lower.length > MAX_EMAIL_LENGTH) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => local.includes(part))) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((fragment) => domain.includes(fragment))) return false;
    if (/\.(png|jpe?g|webp|gif|svg)$/.test(lower)) return false;
    const tld = domain.split('.').pop() ?? '';
    if (tld.length < 2 || tld.length > 24 || ![...tld].every(isAlpha)) return false;
    return true;
}

/**
 * Reads the address that surrounds one `@`. Walking characters outwards keeps
 * the work proportional to the page size — no backtracking, no long freezes.
 */
function readEmailAround(text: string, at: number): string | null {
    let start = at;
    let localLength = 0;
    while (start > 0 && localLength < MAX_LOCAL_LENGTH && isLocalChar(text[start - 1])) {
        start -= 1;
        localLength += 1;
    }
    if (localLength === 0) return null;

    let end = at + 1;
    let labelLength = 0;
    let domainLength = 0;
    let dots = 0;
    while (end < text.length && domainLength < MAX_EMAIL_LENGTH) {
        const char = text[end];
        if (isDomainChar(char)) {
            if (char === '.') {
                if (labelLength === 0) break;
                labelLength = 0;
                dots += 1;
                if (dots >= 4) break;
            } else {
                labelLength += 1;
                if (labelLength > MAX_LABEL_LENGTH) break;
            }
            end += 1;
            domainLength += 1;
            continue;
        }
        break;
    }

    if (dots === 0) return null;
    const candidate = text.slice(start, end).replace(/[.-]+$/, '');
    return candidate.includes('@') ? candidate : null;
}

export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    let url = rawUrl.trim();
    if (url.startsWith('/')) url = `${BASE_URL}${url}`;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
        const parsed = new URL(url);
        if (BLOCKED_HOSTS.some((host) => parsed.hostname.includes(host))) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Explicit contact links first — cheap and always intentional.
    for (const match of html.matchAll(/href=["']mailto:([^"'?\s]+)/gi)) {
        const email = decodeURIComponent(match[1]).trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    // Then any plain address written in the page, read outwards from each `@`.
    let index = html.indexOf('@');
    while (index !== -1) {
        if (index > 0 && index + 1 < html.length) {
            const candidate = readEmailAround(html, index);
            if (candidate) {
                const email = candidate.toLowerCase();
                if (isUsableEmail(email)) found.add(email);
            }
        }
        index = html.indexOf('@', index + 1);
    }

    return [...found];
}

export function extractWebsitesFromHtml(html: string): string[] {
    const found = new Set<string>();
    for (const match of html.matchAll(/href=["'](https?:\/\/[^"']{1,300})["']/gi)) {
        const normalized = normalizeWebsiteUrl(match[1]);
        if (normalized) found.add(normalized);
    }
    return [...found];
}
