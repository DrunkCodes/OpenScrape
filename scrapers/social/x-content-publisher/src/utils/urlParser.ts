/**
 * Detect page type and extract IDs from X URLs (reused from the read Actor).
 */

export type DetectedPageType =
    | 'tweet'
    | 'profile'
    | 'list'
    | 'community'
    | 'space'
    | 'search'
    | 'unknown';

export interface ParsedXUrl {
    detectedPageType: DetectedPageType;
    tweetId: string | null;
    username: string | null;
    listId: string | null;
    communityId: string | null;
    spaceId: string | null;
    sourceUrl: string;
}

const LIST_PATTERNS = [
    /\/i\/lists\/(\d{6,25})\b/i,
    /\/lists\/(\d{6,25})\b/i,
    /[?&]list_id=(\d{6,25})\b/i,
];

const COMMUNITY_PATTERNS = [
    /\/i\/communities\/(\d{6,25})\b/i,
    /\/communities\/(\d{6,25})\b/i,
    /[?&]community_id=(\d{6,25})\b/i,
];

const TWEET_PATTERNS = [
    /(?:twitter\.com|x\.com)\/[^/?#]+\/status\/(\d{6,25})\b/i,
    /(?:twitter\.com|x\.com)\/i\/status\/(\d{6,25})\b/i,
];

const RESERVED_PATHS = new Set([
    'home',
    'search',
    'explore',
    'notifications',
    'messages',
    'settings',
    'i',
    'intent',
    'share',
    'compose',
]);

export function isXUrl(url: string): boolean {
    return /(?:^https?:\/\/)?(?:www\.)?(?:twitter\.com|x\.com)\//i.test(url.trim());
}

export function parseXUrl(rawUrl: string): ParsedXUrl {
    const sourceUrl = rawUrl.trim();
    const base: ParsedXUrl = {
        detectedPageType: 'unknown',
        tweetId: null,
        username: null,
        listId: null,
        communityId: null,
        spaceId: null,
        sourceUrl,
    };

    if (!isXUrl(sourceUrl)) return base;

    for (const pat of TWEET_PATTERNS) {
        const m = sourceUrl.match(pat);
        if (m) {
            const usernameMatch = sourceUrl.match(/(?:twitter\.com|x\.com)\/([^/?#]+)\/status\//i);
            const username =
                usernameMatch && usernameMatch[1].toLowerCase() !== 'i' ? usernameMatch[1] : null;
            return { ...base, detectedPageType: 'tweet', tweetId: m[1], username };
        }
    }

    for (const pat of LIST_PATTERNS) {
        const m = sourceUrl.match(pat);
        if (m) return { ...base, detectedPageType: 'list', listId: m[1] };
    }

    for (const pat of COMMUNITY_PATTERNS) {
        const m = sourceUrl.match(pat);
        if (m) return { ...base, detectedPageType: 'community', communityId: m[1] };
    }

    try {
        const u = new URL(sourceUrl.startsWith('http') ? sourceUrl : `https://${sourceUrl}`);
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length === 1 && !RESERVED_PATHS.has(parts[0].toLowerCase())) {
            return { ...base, detectedPageType: 'profile', username: parts[0].replace(/^@/, '') };
        }
    } catch {
        return base;
    }

    return base;
}

export function extractTweetId(rawUrlOrId: string): string | null {
    const v = rawUrlOrId.trim();
    if (/^\d{5,25}$/.test(v)) return v;
    return parseXUrl(v).tweetId;
}

export function extractCommunityId(rawUrlOrId: string): string | null {
    const v = rawUrlOrId.trim();
    if (/^\d{5,25}$/.test(v)) return v;
    return parseXUrl(v).communityId;
}

export function extractListId(rawUrlOrId: string): string | null {
    const v = rawUrlOrId.trim();
    if (/^\d{5,25}$/.test(v)) return v;
    return parseXUrl(v).listId;
}

/** Build the permalink used as `attachmentUrl` for quote endpoints. */
export function buildQuoteAttachmentUrl(tweetId: string, username?: string | null): string {
    const handle = (username ?? '').trim().replace(/^@+/, '');
    if (handle) return `https://x.com/${handle}/status/${tweetId}`;
    return `https://x.com/i/status/${tweetId}`;
}
