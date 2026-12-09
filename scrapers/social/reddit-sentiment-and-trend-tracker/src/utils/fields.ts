export function utcIsoFromUnix(seconds: number | null | undefined): string | null {
    if (seconds == null || Number.isNaN(seconds)) return null;
    return new Date(seconds * 1000).toISOString();
}

export function accountAgeDays(createdUtc: number | null | undefined): number | null {
    if (createdUtc == null) return null;
    const diffMs = Date.now() - createdUtc * 1000;
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
}

export function stripSubredditPrefix(value: string): string {
    return value.trim().replace(/^\/r\//i, '').replace(/^r\//i, '').split('/')[0] ?? value;
}

export function stripUsernamePrefix(value: string): string {
    return value.trim().replace(/^\/u\//i, '').replace(/^u\//i, '').replace(/^\/user\//i, '').split('/')[0] ?? value;
}

export function redditBaseUrl(): string {
    return 'https://www.reddit.com';
}

export function absoluteRedditUrl(path: string | null | undefined): string | null {
    if (!path) return null;
    if (path.startsWith('http://') || path.startsWith('https://')) return path;
    return `${redditBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}

export function parsePostId(value: string): string | null {
    const trimmed = value.trim();
    const fullnameMatch = trimmed.match(/^t3_([a-z0-9]+)$/i);
    if (fullnameMatch) return fullnameMatch[1]!.toLowerCase();

    const urlMatch = trimmed.match(/\/comments\/([a-z0-9]+)/i);
    if (urlMatch) return urlMatch[1]!.toLowerCase();

    const bareMatch = trimmed.match(/^([a-z0-9]{4,10})$/i);
    return bareMatch ? bareMatch[1]!.toLowerCase() : null;
}

export function parseSubredditFromUrl(url: string): string | null {
    const match = url.match(/reddit\.com\/r\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]!) : null;
}

export function parseUsernameFromUrl(url: string): string | null {
    const match = url.match(/reddit\.com\/(?:u|user)\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]!) : null;
}

export function isRedditUrl(url: string): boolean {
    return /(?:^|\.)reddit\.com/i.test(url) || /redd\.it/i.test(url);
}

export function normalizeKeywords(values: string[] | undefined): string[] {
    return (values ?? []).map((v) => v.trim()).filter(Boolean);
}

export function normalizeSubreddits(values: string[] | undefined): string[] {
    return (values ?? [])
        .map((value) => {
            const trimmed = value.trim();
            if (!trimmed) return '';
            if (trimmed.toLowerCase() === 'all') return 'all';
            const fromUrl = parseSubredditFromUrl(trimmed);
            return stripSubredditPrefix(fromUrl ?? trimmed);
        })
        .filter(Boolean);
}

export function normalizeUsernames(values: string[] | undefined): string[] {
    return (values ?? [])
        .map((value) => {
            const trimmed = value.trim();
            if (!trimmed) return '';
            const fromUrl = parseUsernameFromUrl(trimmed);
            return stripUsernamePrefix(fromUrl ?? trimmed);
        })
        .filter(Boolean);
}

export function keywordMatches(text: string, keywords: string[]): string | null {
    const haystack = text.toLowerCase();
    for (const keyword of keywords) {
        if (haystack.includes(keyword.toLowerCase())) return keyword;
    }
    return null;
}

export function compareFullnames(a: string, b: string): number {
    const [prefixA, idA] = a.split('_');
    const [prefixB, idB] = b.split('_');
    if (prefixA !== prefixB) return prefixA!.localeCompare(prefixB!);
    return idA!.localeCompare(idB!);
}

export function isNewerFullname(candidate: string, sinceId: string): boolean {
    if (!sinceId) return true;
    return compareFullnames(candidate, sinceId) > 0;
}

export function extractSnippet(text: string, alias: string, radius = 60): string {
    const lower = text.toLowerCase();
    const idx = lower.indexOf(alias.toLowerCase());
    if (idx < 0) return text.slice(0, radius * 2).trim();
    const start = Math.max(0, idx - radius);
    const end = Math.min(text.length, idx + alias.length + radius);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < text.length ? '…' : '';
    return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}
