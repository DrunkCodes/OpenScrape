export type TikTokUrlKind = 'video' | 'user' | 'hashtag' | 'music' | 'search' | 'unknown';

export interface ParsedTikTokUrl {
    kind: TikTokUrlKind;
    url: string;
    videoId?: string;
    username?: string;
    hashtag?: string;
    musicId?: string;
    query?: string;
}

export function parseTikTokUrl(raw: string): ParsedTikTokUrl {
    const trimmed = raw.trim();
    if (!trimmed) return { kind: 'unknown', url: trimmed };

    let url = trimmed;
    if (!/^https?:\/\//i.test(url)) {
        if (url.startsWith('@')) url = `https://www.tiktok.com/${url}`;
        else if (url.startsWith('#')) url = `https://www.tiktok.com/tag/${url.slice(1)}`;
        else url = `https://www.tiktok.com/${url.replace(/^\//, '')}`;
    }

    try {
        const u = new URL(url);
        const path = u.pathname;

        const videoMatch = path.match(/\/@([^/]+)\/video\/(\d+)/i);
        if (videoMatch) {
            return {
                kind: 'video',
                url: `https://www.tiktok.com/@${videoMatch[1]}/video/${videoMatch[2]}`,
                username: videoMatch[1],
                videoId: videoMatch[2],
            };
        }

        const bareVideo = path.match(/\/video\/(\d+)/i);
        if (bareVideo) {
            return {
                kind: 'video',
                url: `https://www.tiktok.com/video/${bareVideo[1]}`,
                videoId: bareVideo[1],
            };
        }

        const userMatch = path.match(/^\/@([^/]+)\/?$/i);
        if (userMatch) {
            return {
                kind: 'user',
                url: `https://www.tiktok.com/@${userMatch[1]}`,
                username: userMatch[1],
            };
        }

        const tagMatch = path.match(/\/tag\/([^/?#]+)/i);
        if (tagMatch) {
            return {
                kind: 'hashtag',
                url: `https://www.tiktok.com/tag/${decodeURIComponent(tagMatch[1])}`,
                hashtag: decodeURIComponent(tagMatch[1]),
            };
        }

        const musicMatch = path.match(/\/music\/[^/]*-(\d+)/i) || path.match(/\/music\/(\d+)/i);
        if (musicMatch) {
            return {
                kind: 'music',
                url,
                musicId: musicMatch[1],
            };
        }

        if (path.includes('/search')) {
            return {
                kind: 'search',
                url,
                query: u.searchParams.get('q') ?? undefined,
            };
        }

        return { kind: 'unknown', url };
    } catch {
        return { kind: 'unknown', url: trimmed };
    }
}

export function extractVideoId(input: string): string | null {
    const m = input.match(/(\d{8,})/);
    return m?.[1] ?? null;
}

export function normalizeUsername(input: string): string {
    return input.trim().replace(/^@/, '').split(/[/?#]/)[0] ?? '';
}

export function normalizeHashtag(input: string): string {
    return input.trim().replace(/^#/, '').split(/[/?#]/)[0] ?? '';
}
