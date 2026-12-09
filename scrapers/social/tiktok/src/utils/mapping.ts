import type {
    AccountRecord,
    CommentRecord,
    HashtagRecord,
    SoundRecord,
    SuggestionRecord,
    VideoRecord,
    VideoSource,
} from '../types.js';
import type {
    TikTokComment,
    TikTokHashtag,
    TikTokSound,
    TikTokSuggestion,
    TikTokUser,
    TikTokVideo,
} from './parse.js';

export function nowIso(): string {
    return new Date().toISOString();
}

export function createTimeIso(ts: number | null | undefined): string | null {
    if (ts == null || !Number.isFinite(ts)) return null;
    const ms = ts > 1e12 ? ts : ts * 1000;
    return new Date(ms).toISOString();
}

function base(region: string, url: string) {
    return {
        region,
        scrapedAt: nowIso(),
        url,
    };
}

export function mapSuggestion(
    s: TikTokSuggestion,
    region: string,
    position: number,
): SuggestionRecord {
    return {
        featureType: 'suggestion',
        ...base(
            region,
            s.query
                ? `https://www.tiktok.com/search?q=${encodeURIComponent(s.query)}`
                : 'https://www.tiktok.com/search',
        ),
        content: s.content,
        groupId: s.groupId,
        query: s.query,
        isHashtag:
            s.content.trim().startsWith('#') ||
            (!s.content.includes(' ') && /^[\w]+$/.test(s.content.replace(/_/g, ''))),
        position,
    };
}

export function mapVideo(
    v: TikTokVideo & {
        engagementFetched?: boolean;
        accountDetailsFetched?: boolean;
        account?: {
            userId?: string | null;
            uniqueId?: string | null;
            nickname?: string | null;
            signature?: string | null;
            verified?: boolean | null;
            followerCount?: number | null;
            followingCount?: number | null;
            heartCount?: number | null;
            videoCount?: number | null;
            avatarUrl?: string | null;
            profileUrl?: string | null;
            profileRegion?: string | null;
        } | null;
    },
    region: string,
    videoSource: VideoSource,
    position: number,
    extra: {
        relatedToVideoId?: string | null;
        username?: string | null;
        searchStrategy?: string | null;
    } = {},
): VideoRecord {
    const acc = v.account;
    return {
        featureType: 'video',
        videoSource,
        ...base(region, v.url),
        videoId: v.id,
        description: v.desc || null,
        author: v.author,
        authorId: v.authorId,
        authorNickname: v.authorNickname,
        playCount: v.playCount,
        diggCount: v.diggCount,
        commentCount: v.commentCount,
        shareCount: v.shareCount,
        collectCount: v.collectCount,
        createTime: createTimeIso(v.createTime),
        createTimeUnix: v.createTime,
        durationSec: v.durationSec,
        musicId: v.musicId,
        musicTitle: v.musicTitle,
        musicAuthor: v.musicAuthor,
        hashtags: v.hashtags,
        coverUrl: v.coverUrl,
        downloadUrl: v.downloadUrl,
        searchQuery: v.searchQuery,
        isAd: v.isAd,
        position,
        engagementFetched: v.engagementFetched === true,
        accountDetailsFetched: v.accountDetailsFetched === true,
        // Only product-safe strategy (e.g. tag:cooking). Technical channels stripped in finalize.
        searchStrategy: publicSearchStrategy(extra.searchStrategy),
        relatedToVideoId: extra.relatedToVideoId ?? null,
        profileUsername: extra.username ?? (videoSource === 'user' ? v.author : null),
        accountUserId: acc?.userId ?? null,
        accountUniqueId: acc?.uniqueId ?? v.author,
        accountNickname: acc?.nickname ?? null,
        accountSignature: acc?.signature ?? null,
        accountVerified: acc?.verified ?? null,
        accountFollowerCount: acc?.followerCount ?? null,
        accountFollowingCount: acc?.followingCount ?? null,
        accountHeartCount: acc?.heartCount ?? null,
        accountVideoCount: acc?.videoCount ?? null,
        accountAvatarUrl: acc?.avatarUrl ?? null,
        accountProfileUrl:
            acc?.profileUrl ?? (v.author ? `https://www.tiktok.com/@${v.author}` : null),
        accountRegion: acc?.profileRegion ?? null,
    };
}

/** Public searchStrategy only — never xhr/chromium/dom channel names. */
export function publicSearchStrategy(raw?: string | null): string | null {
    if (!raw || raw === 'none') return null;
    if (raw.startsWith('tag:')) return raw;
    if (raw.startsWith('#')) return `tag:${raw.slice(1)}`;
    return null;
}

export function mapHashtag(
    h: TikTokHashtag,
    region: string,
    position: number,
): HashtagRecord {
    return {
        featureType: 'hashtag',
        ...base(region, h.url),
        hashtagId: h.id,
        name: h.name,
        views: h.views,
        videoCount: h.videoCount ?? null,
        description: h.description ?? null,
        coverUrl: h.coverUrl,
        position,
    };
}

export function mapSound(s: TikTokSound, region: string, position: number): SoundRecord {
    return {
        featureType: 'sound',
        ...base(region, s.url || 'https://www.tiktok.com/'),
        musicId: s.id,
        title: s.title,
        author: s.author,
        videoCount: s.videoCount,
        coverUrl: s.coverUrl,
        position,
    };
}

export function mapUser(
    u: TikTokUser,
    region: string,
    extra: { discoveryQuery?: string | null } = {},
): AccountRecord {
    return {
        featureType: 'account',
        ...base(region, u.url),
        userId: u.id,
        uniqueId: u.uniqueId,
        nickname: u.nickname,
        signature: u.signature,
        verified: u.verified,
        followerCount: u.followerCount,
        followingCount: u.followingCount,
        heartCount: u.heartCount,
        videoCount: u.videoCount,
        diggCount: u.diggCount,
        friendCount: u.friendCount,
        avatarUrl: u.avatarUrl,
        profileRegion: u.region,
        secUid: u.secUid,
        bioLink: u.bioLink,
        privateAccount: u.privateAccount,
        isCommerce: u.isCommerce,
        language: u.language,
        createTime: createTimeIso(u.createTime),
        discoveryQuery: extra.discoveryQuery ?? null,
    };
}

export function mapComment(
    c: TikTokComment,
    region: string,
    position: number,
): CommentRecord {
    return {
        featureType: 'comment',
        ...base(region, c.url),
        commentId: c.id,
        text: c.text,
        createTime: createTimeIso(c.createTime),
        diggCount: c.diggCount,
        replyCount: c.replyCount,
        author: c.author,
        authorId: c.authorId,
        videoId: c.videoId,
        position,
    };
}

/** Client-side filters for video rows */
export function passesVideoFilters(
    v: { playCount: number; createTime: number | null },
    opts: { minPlays?: number; publishedWithin?: 'any' | '7d' | '30d' | '90d' },
): boolean {
    if (opts.minPlays && opts.minPlays > 0 && v.playCount < opts.minPlays) return false;
    if (opts.publishedWithin && opts.publishedWithin !== 'any' && v.createTime) {
        const days =
            opts.publishedWithin === '7d' ? 7 : opts.publishedWithin === '30d' ? 30 : 90;
        const cutoff = Date.now() / 1000 - days * 86400;
        const ts = v.createTime > 1e12 ? v.createTime / 1000 : v.createTime;
        if (ts < cutoff) return false;
    }
    return true;
}
