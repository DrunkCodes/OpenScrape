import * as cheerio from 'cheerio';

export type LinkedInKind = 'in' | 'company' | 'posts';

const HANDLE = '[a-zA-Z0-9\\-_%]+';
const SKIP_HANDLES = new Set(['login', 'signup', 'feed', 'jobs', 'learning', 'pulse', 'help']);

const DIRECT_RES: Record<LinkedInKind, RegExp> = {
    in: new RegExp(`https?:\\/\\/[a-z]{0,3}\\.?linkedin\\.com\\/in\\/${HANDLE}`, 'gi'),
    company: new RegExp(`https?:\\/\\/[a-z]{0,3}\\.?linkedin\\.com\\/company\\/${HANDLE}`, 'gi'),
    posts: new RegExp(`https?:\\/\\/[a-z]{0,3}\\.?linkedin\\.com\\/(?:posts\\/${HANDLE}|feed\\/update\\/urn:li:activity:\\d+)`, 'gi'),
};

/** Normalize post/activity URL to a fetchable activity permalink. */
export function normalizePostUrl(url: string): string | null {
    const clean = url.split(/[?#]/)[0];
    const activity = /urn:li:activity:(\d+)/i.exec(clean) || /activity[-_:](\d{10,25})/i.exec(clean);
    if (activity) {
        return `https://www.linkedin.com/feed/update/urn:li:activity:${activity[1]}/`;
    }
    const posts = /linkedin\.com\/posts\/([a-zA-Z0-9\-_%]+)/i.exec(clean);
    if (posts) {
        return `https://www.linkedin.com/posts/${decodeURIComponent(posts[1])}`;
    }
    return null;
}

/** Normalize a LinkedIn URL to canonical form without query/fragment. */
export function normalizeLinkedInUrl(url: string, kind: LinkedInKind): string | null {
    if (kind === 'posts') {
        return normalizePostUrl(url);
    }
    const clean = url.split(/[?#]/)[0].replace(/\/+$/, '');
    const m =
        kind === 'in'
            ? /linkedin\.com\/in\/([a-zA-Z0-9\-_%]+)/i.exec(clean)
            : kind === 'company'
              ? /linkedin\.com\/company\/([a-zA-Z0-9\-_%]+)/i.exec(clean)
              : /linkedin\.com\/posts\/([a-zA-Z0-9\-_%]+)/i.exec(clean);
    if (!m) return null;
    const handle = decodeURIComponent(m[1]).replace(/\/+$/, '');
    if (!handle || SKIP_HANDLES.has(handle.toLowerCase())) return null;
    const base = kind === 'in' ? 'in' : kind === 'company' ? 'company' : 'posts';
    return `https://www.linkedin.com/${base}/${handle}`;
}

function addFromRegex(text: string, kind: LinkedInKind, out: Set<string>): void {
    for (const m of text.matchAll(DIRECT_RES[kind])) {
        const n = normalizeLinkedInUrl(m[0], kind);
        if (n) out.add(n);
    }
    const bare =
        kind === 'in'
            ? /(?:www\.)?linkedin\.com\/in\/([a-zA-Z0-9\-_%]+)/gi
            : kind === 'company'
              ? /(?:www\.)?linkedin\.com\/company\/([a-zA-Z0-9\-_%]+)/gi
              : /(?:www\.)?linkedin\.com\/(?:posts\/([a-zA-Z0-9\-_%]+)|feed\/update\/urn:li:activity:(\d+))/gi;
    for (const m of text.matchAll(bare)) {
        if (kind === 'posts') {
            const raw = m[0].startsWith('http') ? m[0] : `https://www.linkedin.com/${m[0]}`;
            const n = normalizePostUrl(raw);
            if (n) out.add(n);
            continue;
        }
        const n = normalizeLinkedInUrl(`https://www.linkedin.com/${kind === 'in' ? 'in' : 'company'}/${m[1]}`, kind);
        if (n) out.add(n);
    }

    if (kind === 'posts') {
        for (const m of text.matchAll(/urn:li:activity:(\d{10,25})/gi)) {
            out.add(`https://www.linkedin.com/feed/update/urn:li:activity:${m[1]}/`);
        }
    }
}

function decodeRedirect(url: string): string | null {
    try {
        const u = new URL(url, 'https://example.com');
        for (const key of ['uddg', 'u', 'url', 'q', 'redirect']) {
            const val = u.searchParams.get(key);
            if (val && /linkedin\.com/i.test(val)) return decodeURIComponent(val);
        }
    } catch {
        /* ignore */
    }
    return null;
}

const SEARCH_ENGINE_HOSTS = /bing\.com|google\.com|duckduckgo\.com|brave\.com|startpage\.com/i;

function decodeWebRedirect(url: string): string | null {
    if (!url) return null;
    try {
        const u = new URL(url, 'https://example.com');
        for (const key of ['uddg', 'u', 'url', 'q', 'redirect']) {
            const val = u.searchParams.get(key);
            if (!val) continue;
            const decoded = decodeURIComponent(val);
            if (/^https?:\/\//i.test(decoded)) return decoded;
        }
    } catch {
        /* ignore */
    }

    for (const m of url.matchAll(/u=a1([A-Za-z0-9\-_]+)/g)) {
        try {
            const pad = m[1] + '='.repeat((4 - (m[1].length % 4)) % 4);
            const decoded = Buffer.from(pad, 'base64url').toString('utf-8');
            if (/^https?:\/\//i.test(decoded)) return decoded;
        } catch {
            /* ignore */
        }
    }

    return url.startsWith('http') ? url : null;
}

/** Extract outbound web URLs from a search-engine results page. */
export function extractWebUrls(html: string, max = 20): string[] {
    const out = new Set<string>();
    const expanded = unescapeEmbedded(html);

    const tryAdd = (raw: string) => {
        const trimmed = raw.trim();
        if (!trimmed) return;
        const decoded = decodeWebRedirect(trimmed) ?? (trimmed.startsWith('http') ? trimmed : null);
        if (!decoded || !/^https?:\/\//i.test(decoded)) return;
        if (SEARCH_ENGINE_HOSTS.test(decoded)) return;
        out.add(decoded.split('?')[0]);
    };

    for (const m of expanded.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) {
        tryAdd(m[0]);
    }

    try {
        const $ = cheerio.load(html);
        $('a[href]').each((_, el) => tryAdd($(el).attr('href') ?? ''));
        $('cite').each((_, el) => tryAdd($(el).text()));
    } catch {
        /* ignore */
    }

    return [...out].slice(0, max);
}

/** Unescape JSON / SvelteKit embedded URLs (Brave serves these). */
function unescapeEmbedded(html: string): string {
    return html
        .replace(/\\u002F/gi, '/')
        .replace(/\\\//g, '/')
        .replace(/\\u0026/gi, '&');
}

/** Extract LinkedIn URLs from raw HTML/text using every encoding trick we've seen. */
export function extractLinkedInUrls(html: string, kind: LinkedInKind): string[] {
    const out = new Set<string>();
    const expanded = unescapeEmbedded(html);

    addFromRegex(html, kind, out);
    addFromRegex(expanded, kind, out);

    // Bing base64 redirect blobs: u=a1aHR0cHM...
    for (const m of expanded.matchAll(/u=a1([A-Za-z0-9\-_]+)/g)) {
        try {
            const pad = m[1] + '='.repeat((4 - (m[1].length % 4)) % 4);
            const decoded = Buffer.from(pad, 'base64url').toString('utf-8');
            addFromRegex(decoded, kind, out);
        } catch {
            /* ignore */
        }
    }

    // DuckDuckGo / Google redirect params
    for (const m of expanded.matchAll(/uddg=([^&"'\\s]+)/g)) {
        try {
            addFromRegex(decodeURIComponent(m[1]), kind, out);
        } catch {
            /* ignore */
        }
    }
    for (const m of expanded.matchAll(/[?&]q=(https?[^&"'\\s]+)/g)) {
        try {
            addFromRegex(decodeURIComponent(m[1]), kind, out);
        } catch {
            /* ignore */
        }
    }

    // JSON-embedded URLs: "url":"https://www.linkedin.com/..."
    for (const m of expanded.matchAll(/"url"\s*:\s*"(https?:\\?\/\\?\/[^"]+linkedin[^"]+)"/gi)) {
        addFromRegex(unescapeEmbedded(m[1]), kind, out);
    }

    try {
        const $ = cheerio.load(html);
        $('a[href]').each((_, el) => {
            const href = $(el).attr('href') ?? '';
            const decoded = decodeRedirect(href) ?? href;
            addFromRegex(decoded, kind, out);
        });
        $('cite').each((_, el) => {
            addFromRegex($(el).text(), kind, out);
        });
    } catch {
        /* ignore */
    }

    return [...out];
}

/** True when the response looks like a block/captcha rather than results. */
export function isBlockedResponse(status: number, html: string): boolean {
    if (status === 429 || status === 403 || status === 503) return true;
    const sample = html.slice(0, 12_000).toLowerCase();
    return (
        sample.includes('captcha') ||
        sample.includes('unusual traffic') ||
        sample.includes('verify you are human') ||
        sample.includes('enable javascript') ||
        sample.includes('access denied') ||
        sample.includes('anomaly.js') ||
        sample.includes('challenge-form') ||
        (status >= 400 && html.length < 2000)
    );
}
