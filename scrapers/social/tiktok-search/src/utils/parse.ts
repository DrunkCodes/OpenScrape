/**
 * Parse TikTok JSON payloads — ported from Video Studio parse.py + discover.py
 */

export interface TikTokSuggestion {
    content: string;
    groupId: string | null;
    source: string;
    query: string | null;
    extra: Record<string, unknown>;
}

export interface TikTokHashtag {
    id: string;
    name: string;
    views: number;
    coverUrl: string | null;
    url: string;
    source: string;
    /** Filled when challenge/detail hydrate runs */
    videoCount?: number | null;
    description?: string | null;
}

export interface TikTokSound {
    id: string;
    title: string;
    author: string | null;
    videoCount: number;
    coverUrl: string | null;
    url: string;
    source: string;
}

export interface TikTokVideo {
    id: string;
    desc: string;
    author: string | null;
    authorId: string | null;
    authorNickname: string | null;
    playCount: number;
    diggCount: number;
    commentCount: number;
    shareCount: number;
    collectCount: number;
    createTime: number | null;
    durationSec: number | null;
    musicId: string | null;
    musicTitle: string | null;
    musicAuthor: string | null;
    hashtags: string[];
    url: string;
    coverUrl: string | null;
    downloadUrl: string | null;
    searchQuery: string | null;
    source: string;
    isAd: boolean | null;
    region: string | null;
}

export interface TikTokUser {
    id: string;
    uniqueId: string;
    nickname: string | null;
    signature: string | null;
    verified: boolean;
    followerCount: number;
    followingCount: number;
    heartCount: number;
    videoCount: number;
    diggCount: number;
    friendCount: number;
    avatarUrl: string | null;
    url: string;
    region: string | null;
    secUid: string | null;
    bioLink: string | null;
    privateAccount: boolean | null;
    isCommerce: boolean | null;
    language: string | null;
    createTime: number | null;
    source: string;
}

export interface TikTokComment {
    id: string;
    text: string;
    createTime: number | null;
    diggCount: number;
    replyCount: number;
    author: string | null;
    authorId: string | null;
    videoId: string;
    url: string;
    source: string;
}

function asInt(value: unknown): number {
    if (value === null || value === undefined || value === '') return 0;
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function parseViewCount(text: unknown): number {
    if (text === null || text === undefined) return 0;
    if (typeof text === 'number') return Math.trunc(text);
    let raw = String(text)
        .trim()
        .toLowerCase()
        .replace(/,/g, '')
        .replace(/ views?/g, '')
        .replace(/videos?/g, '')
        .trim();
    if (!raw) return 0;
    let mult = 1;
    if (raw.endsWith('b')) {
        mult = 1_000_000_000;
        raw = raw.slice(0, -1);
    } else if (raw.endsWith('m')) {
        mult = 1_000_000;
        raw = raw.slice(0, -1);
    } else if (raw.endsWith('k')) {
        mult = 1_000;
        raw = raw.slice(0, -1);
    }
    const n = Number.parseFloat(raw);
    if (Number.isFinite(n)) return Math.trunc(n * mult);
    const digits = raw.replace(/[^\d.]/g, '');
    const d = Number.parseFloat(digits);
    return Number.isFinite(d) ? Math.trunc(d * mult) : 0;
}

export function parseSuggestions(
    payload: Record<string, unknown>,
    options: { query?: string | null; limit?: number } = {},
): TikTokSuggestion[] {
    const limit = options.limit ?? 20;
    const raw = (payload.sug_list ?? payload.data) as unknown;
    if (!Array.isArray(raw)) return [];

    const out: TikTokSuggestion[] = [];
    for (const row of raw) {
        if (!row || typeof row !== 'object') continue;
        const r = row as Record<string, unknown>;
        const word = (r.word_record ?? {}) as Record<string, unknown>;
        const content = String(r.content ?? word.words_content ?? '').trim();
        if (!content) continue;
        out.push({
            content,
            groupId: word.group_id != null ? String(word.group_id) : null,
            source: 'search_preview',
            query: options.query ?? null,
            extra: {
                sug_type: r.sug_type,
                extra_info: r.extra_info ?? {},
            },
        });
        if (out.length >= limit) break;
    }
    return out;
}

export function parseOneItem(
    item: Record<string, unknown>,
    options: { searchQuery?: string | null; source?: string } = {},
): TikTokVideo | null {
    const videoId = String(item.id ?? item.aweme_id ?? '').trim();
    if (!videoId) return null;

    const stats = (item.stats ?? item.statistics ?? item.statsV2 ?? {}) as Record<string, unknown>;
    const author = (item.author ?? item.authorInfo ?? {}) as Record<string, unknown>;
    const music = (item.music ?? {}) as Record<string, unknown>;
    const challenges = (item.challenges ?? item.cha_list ?? item.textExtra ?? []) as unknown[];
    const videoMeta = (item.video ?? {}) as Record<string, unknown>;

    const hashtags: string[] = [];
    if (Array.isArray(challenges)) {
        for (const ch of challenges) {
            if (ch && typeof ch === 'object') {
                const c = ch as Record<string, unknown>;
                const title = c.title ?? c.cha_name ?? c.hashtagName ?? c.hashtag_name;
                if (title) hashtags.push(String(title).replace(/^#/, ''));
            } else if (typeof ch === 'string') {
                hashtags.push(ch.replace(/^#/, ''));
            }
        }
    }

    const authorName =
        (author.uniqueId as string) ||
        (author.unique_id as string) ||
        (author.nickname as string) ||
        (author.nickName as string) ||
        null;

    const url =
        (item.share_url as string) ||
        (authorName
            ? `https://www.tiktok.com/@${authorName}/video/${videoId}`
            : `https://www.tiktok.com/video/${videoId}`);

    const intStat = (...keys: string[]): number => {
        for (const key of keys) {
            if (stats[key] != null) return asInt(stats[key]);
        }
        return 0;
    };

    let createTime: number | null = null;
    const ct = item.createTime ?? item.create_time;
    if (ct != null) {
        const n = Number(ct);
        createTime = Number.isFinite(n) ? Math.trunc(n) : null;
    }

    let durationSec: number | null = null;
    const dur = videoMeta.duration ?? videoMeta.durationSec;
    if (dur != null) {
        const n = Number(dur);
        // TikTok often reports duration in ms for some surfaces
        durationSec = Number.isFinite(n) ? (n > 1000 ? n / 1000 : n) : null;
    }

    let coverUrl: string | null = null;
    const cover = videoMeta.cover ?? videoMeta.originCover ?? videoMeta.dynamicCover;
    if (typeof cover === 'string') coverUrl = cover;
    else if (cover && typeof cover === 'object') {
        const c = cover as Record<string, unknown>;
        const urlList = c.url_list ?? c.urlList;
        if (Array.isArray(urlList) && urlList[0]) coverUrl = String(urlList[0]);
        else if (c.url) coverUrl = String(c.url);
    }

    let downloadUrl: string | null = null;
    const playAddr = videoMeta.playAddr ?? videoMeta.downloadAddr;
    if (playAddr && typeof playAddr === 'object') {
        const p = playAddr as Record<string, unknown>;
        const urlList = p.url_list ?? p.urlList;
        if (Array.isArray(urlList) && urlList[0]) downloadUrl = String(urlList[0]);
    } else if (typeof playAddr === 'string') {
        downloadUrl = playAddr;
    }

    return {
        id: videoId,
        desc: String(item.desc ?? item.description ?? ''),
        author: authorName,
        authorId: author.id != null ? String(author.id) : author.uid != null ? String(author.uid) : null,
        authorNickname: author.nickname != null ? String(author.nickname) : null,
        playCount: intStat('playCount', 'play_count', 'viewCount'),
        diggCount: intStat('diggCount', 'digg_count', 'likeCount'),
        commentCount: intStat('commentCount', 'comment_count'),
        shareCount: intStat('shareCount', 'share_count'),
        collectCount: intStat('collectCount', 'collect_count'),
        createTime,
        durationSec,
        musicId: music.id != null ? String(music.id) : music.mid != null ? String(music.mid) : null,
        musicTitle: music.title != null ? String(music.title) : null,
        musicAuthor: music.authorName != null ? String(music.authorName) : music.author != null ? String(music.author) : null,
        hashtags: hashtags.slice(0, 20),
        url,
        coverUrl,
        downloadUrl,
        searchQuery: options.searchQuery ?? null,
        source: options.source ?? 'search',
        isAd: typeof item.isAd === 'boolean' ? item.isAd : null,
        region: item.region != null ? String(item.region) : null,
    };
}

export function parseItemList(
    payload: Record<string, unknown>,
    options: { searchQuery?: string | null; limit?: number; source?: string } = {},
): TikTokVideo[] {
    const limit = options.limit ?? 20;
    const items = (payload.itemList ?? payload.item_list ?? payload.aweme_list ?? []) as unknown;
    if (!Array.isArray(items)) return [];

    const videos: TikTokVideo[] = [];
    for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const parsed = parseOneItem(item as Record<string, unknown>, options);
        if (parsed) videos.push(parsed);
        if (videos.length >= limit) break;
    }
    return videos;
}

export function parseDiscoverPayload(
    payload: Record<string, unknown>,
): { hashtags: TikTokHashtag[]; sounds: TikTokSound[] } {
    const hashtags: TikTokHashtag[] = [];
    const sounds: TikTokSound[] = [];
    const body = payload.body;
    if (!Array.isArray(body)) return { hashtags, sounds };

    for (const section of body) {
        if (!section || typeof section !== 'object') continue;
        const explore = (section as Record<string, unknown>).exploreList;
        if (!Array.isArray(explore)) continue;
        for (const row of explore) {
            if (!row || typeof row !== 'object') continue;
            const card = ((row as Record<string, unknown>).cardItem ?? row) as Record<string, unknown>;
            const cardType = card.type;
            const extra = (card.extraInfo ?? {}) as Record<string, unknown>;
            const title = String(card.title ?? '').trim();
            const link = String(card.link ?? '');
            const cover = card.cover;

            if (cardType === 3 || title.startsWith('#') || extra.challengeId) {
                const name = String(extra.challengeName ?? title)
                    .replace(/^#/, '')
                    .trim();
                if (!name) continue;
                hashtags.push({
                    id: String(extra.challengeId ?? card.id ?? name),
                    name,
                    views: parseViewCount(extra.views ?? card.subTitle),
                    coverUrl: cover != null ? String(cover) : null,
                    url: link.startsWith('/')
                        ? `https://www.tiktok.com${link}`
                        : link || `https://www.tiktok.com/tag/${name}`,
                    source: 'discover',
                });
            } else if (cardType === 1 || extra.musicId) {
                const musicId = String(extra.musicId ?? card.id ?? '');
                if (!musicId && !title) continue;
                sounds.push({
                    id: musicId || title,
                    title: title || 'TikTok sound',
                    author: String(card.description ?? extra.author ?? '') || null,
                    videoCount: parseViewCount(extra.posts ?? extra.videoCount ?? card.subTitle),
                    coverUrl: cover != null ? String(cover) : null,
                    url: link.startsWith('/') ? `https://www.tiktok.com${link}` : link,
                    source: 'discover',
                });
            }
        }
    }

    const seenH = new Set<string>();
    const uniqH = hashtags
        .sort((a, b) => b.views - a.views)
        .filter((h) => {
            const key = h.name.toLowerCase();
            if (seenH.has(key)) return false;
            seenH.add(key);
            return true;
        });

    const seenS = new Set<string>();
    const uniqS = sounds
        .sort((a, b) => b.videoCount - a.videoCount)
        .filter((s) => {
            const key = s.id || s.title.toLowerCase();
            if (seenS.has(key)) return false;
            seenS.add(key);
            return true;
        });

    return { hashtags: uniqH, sounds: uniqS };
}

function avatarFromUser(user: Record<string, unknown>): string | null {
    const avatar =
        user.avatarLarger ??
        user.avatarMedium ??
        user.avatarThumb ??
        user.avatar_larger ??
        user.avatar_thumb;
    if (typeof avatar === 'string') return avatar;
    if (avatar && typeof avatar === 'object') {
        const a = avatar as Record<string, unknown>;
        const urlList = a.url_list ?? a.urlList;
        if (Array.isArray(urlList) && urlList[0]) return String(urlList[0]);
    }
    return null;
}

function bioLinkFromUser(user: Record<string, unknown>): string | null {
    const link = user.bioLink ?? user.bio_link;
    if (typeof link === 'string' && link) return link;
    if (link && typeof link === 'object') {
        const l = link as Record<string, unknown>;
        if (l.link) return String(l.link);
        if (l.url) return String(l.url);
    }
    if (user.bioLinkLink) return String(user.bioLinkLink);
    return null;
}

export function parseUserDetail(payload: Record<string, unknown>): TikTokUser | null {
    const userInfo = (payload.userInfo ?? payload) as Record<string, unknown>;
    const user = (userInfo.user ?? userInfo) as Record<string, unknown>;
    const stats = (userInfo.stats ?? user.stats ?? user.statsV2 ?? {}) as Record<string, unknown>;
    const uniqueId = String(user.uniqueId ?? user.unique_id ?? '').trim();
    if (!uniqueId) return null;

    const verified = Boolean(
        user.verified || user.customVerify || user.custom_verify || user.enterpriseVerifyReason,
    );

    let createTime: number | null = null;
    const ct = user.createTime ?? user.create_time;
    if (ct != null) {
        const n = Number(ct);
        createTime = Number.isFinite(n) ? Math.trunc(n) : null;
    }

    return {
        id: String(user.id ?? user.uid ?? uniqueId),
        uniqueId,
        nickname: user.nickname != null ? String(user.nickname) : null,
        signature: user.signature != null ? String(user.signature) : null,
        verified,
        followerCount: asInt(stats.followerCount ?? stats.follower_count),
        followingCount: asInt(stats.followingCount ?? stats.following_count),
        heartCount: asInt(stats.heartCount ?? stats.heart ?? stats.heart_count),
        videoCount: asInt(stats.videoCount ?? stats.video_count),
        diggCount: asInt(stats.diggCount ?? stats.digg_count),
        friendCount: asInt(stats.friendCount ?? stats.friend_count),
        avatarUrl: avatarFromUser(user),
        url: `https://www.tiktok.com/@${uniqueId}`,
        region: user.region != null ? String(user.region) : null,
        secUid: user.secUid != null ? String(user.secUid) : user.sec_uid != null ? String(user.sec_uid) : null,
        bioLink: bioLinkFromUser(user),
        privateAccount:
            typeof user.privateAccount === 'boolean'
                ? user.privateAccount
                : typeof user.secret === 'boolean'
                  ? user.secret
                  : null,
        isCommerce:
            typeof user.commerceUserInfo === 'object' ||
            Boolean(user.commerceUser) ||
            Boolean(user.is_commerce_user) ||
            null,
        language: user.language != null ? String(user.language) : null,
        createTime,
        source: 'user_detail',
    };
}

/** Parse /api/search/user/preview/ (and similar) into light user hits. */
export function parseUserSearchPreview(
    payload: Record<string, unknown>,
    options: { query?: string; limit?: number } = {},
): TikTokUser[] {
    const limit = options.limit ?? 20;
    const lists = [
        payload.user_list,
        payload.userList,
        payload.sug_list,
        payload.data,
    ];
    const out: TikTokUser[] = [];
    const seen = new Set<string>();

    for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const row of list) {
            if (!row || typeof row !== 'object') continue;
            const r = row as Record<string, unknown>;
            // Shapes: { user_info: {...} } | { user: {...} } | flat user | suggestion with unique_id
            const userObj = (r.user_info ?? r.userInfo ?? r.user ?? r) as Record<string, unknown>;
            const uniqueId = String(
                userObj.unique_id ?? userObj.uniqueId ?? r.unique_id ?? r.uniqueId ?? '',
            ).trim();
            // Skip pure text suggestions without user id
            if (!uniqueId || uniqueId.includes(' ')) continue;
            if (seen.has(uniqueId.toLowerCase())) continue;
            seen.add(uniqueId.toLowerCase());

            const stats = (userObj.stats ?? r.stats ?? {}) as Record<string, unknown>;
            out.push({
                id: String(userObj.uid ?? userObj.id ?? uniqueId),
                uniqueId,
                nickname:
                    userObj.nickname != null
                        ? String(userObj.nickname)
                        : r.nickname != null
                          ? String(r.nickname)
                          : null,
                signature: userObj.signature != null ? String(userObj.signature) : null,
                verified: Boolean(
                    userObj.verified || userObj.custom_verify || userObj.customVerify,
                ),
                followerCount: asInt(
                    stats.followerCount ??
                        stats.follower_count ??
                        userObj.follower_count ??
                        userObj.followerCount,
                ),
                followingCount: asInt(stats.followingCount ?? stats.following_count),
                heartCount: asInt(stats.heartCount ?? stats.heart ?? stats.heart_count),
                videoCount: asInt(stats.videoCount ?? stats.video_count ?? userObj.aweme_count),
                diggCount: asInt(stats.diggCount ?? stats.digg_count),
                friendCount: asInt(stats.friendCount ?? stats.friend_count),
                avatarUrl: avatarFromUser(userObj),
                url: `https://www.tiktok.com/@${uniqueId}`,
                region: userObj.region != null ? String(userObj.region) : null,
                secUid:
                    userObj.secUid != null
                        ? String(userObj.secUid)
                        : userObj.sec_uid != null
                          ? String(userObj.sec_uid)
                          : null,
                bioLink: bioLinkFromUser(userObj),
                privateAccount: null,
                isCommerce: null,
                language: null,
                createTime: null,
                source: 'user_search_preview',
            });
            if (out.length >= limit) return out;
        }
    }
    return out;
}

export function parseComments(
    payload: Record<string, unknown>,
    videoId: string,
    limit = 50,
): TikTokComment[] {
    const list = (payload.comments ?? payload.comment_list ?? []) as unknown;
    if (!Array.isArray(list)) return [];

    const out: TikTokComment[] = [];
    for (const row of list) {
        if (!row || typeof row !== 'object') continue;
        const c = row as Record<string, unknown>;
        const user = (c.user ?? c.user_info ?? {}) as Record<string, unknown>;
        const id = String(c.cid ?? c.id ?? '').trim();
        if (!id) continue;
        const author =
            (user.unique_id as string) ||
            (user.uniqueId as string) ||
            (user.nickname as string) ||
            null;
        out.push({
            id,
            text: String(c.text ?? c.content ?? ''),
            createTime: c.create_time != null ? asInt(c.create_time) : c.createTime != null ? asInt(c.createTime) : null,
            diggCount: asInt(c.digg_count ?? c.diggCount ?? c.like_count),
            replyCount: asInt(c.reply_comment_total ?? c.reply_count ?? c.replyCount),
            author,
            authorId: user.uid != null ? String(user.uid) : user.id != null ? String(user.id) : null,
            videoId,
            url: `https://www.tiktok.com/@/video/${videoId}`,
            source: 'comment_list',
        });
        if (out.length >= limit) break;
    }
    return out;
}

/** Walk rehydration / SIGI JSON for first itemStruct-like video object. */
export function findItemStruct(obj: unknown, depth = 0): Record<string, unknown> | null {
    if (depth > 14 || obj == null) return null;
    if (typeof obj !== 'object') return null;

    // Fast path: TikTok web SSR shape from Video Studio XHR findings
    if (!Array.isArray(obj) && depth === 0) {
        const scope = obj as Record<string, unknown>;
        const detail = scope['webapp.video-detail'] as Record<string, unknown> | undefined;
        const itemInfo = detail?.itemInfo as Record<string, unknown> | undefined;
        if (itemInfo?.itemStruct && typeof itemInfo.itemStruct === 'object') {
            return itemInfo.itemStruct as Record<string, unknown>;
        }
    }

    if (Array.isArray(obj)) {
        for (const v of obj) {
            const found = findItemStruct(v, depth + 1);
            if (found) return found;
        }
        return null;
    }
    const rec = obj as Record<string, unknown>;
    if (rec.itemStruct && typeof rec.itemStruct === 'object') {
        return rec.itemStruct as Record<string, unknown>;
    }
    if (
        rec.id &&
        rec.stats &&
        (rec.desc != null || rec.author) &&
        String(rec.id).length > 10
    ) {
        return rec;
    }
    for (const v of Object.values(rec)) {
        const found = findItemStruct(v, depth + 1);
        if (found) return found;
    }
    return null;
}

export function findUserStruct(obj: unknown, depth = 0): Record<string, unknown> | null {
    if (depth > 14 || obj == null) return null;
    if (typeof obj !== 'object') return null;
    if (Array.isArray(obj)) {
        for (const v of obj) {
            const found = findUserStruct(v, depth + 1);
            if (found) return found;
        }
        return null;
    }
    const rec = obj as Record<string, unknown>;
    if (rec.userInfo && typeof rec.userInfo === 'object') {
        return rec.userInfo as Record<string, unknown>;
    }
    if (rec.uniqueId && (rec.stats || rec.signature != null || rec.nickname != null)) {
        return rec;
    }
    for (const v of Object.values(rec)) {
        const found = findUserStruct(v, depth + 1);
        if (found) return found;
    }
    return null;
}

export function extractUniversalData(html: string): Record<string, unknown> | null {
    // Prefer indexOf + slice over non-greedy regex for large JSON blobs
    const marker = 'id="__UNIVERSAL_DATA_FOR_REHYDRATION__"';
    const idx = html.indexOf(marker);
    if (idx >= 0) {
        const start = html.indexOf('>', idx) + 1;
        const end = html.indexOf('</script>', start);
        if (start > 0 && end > start) {
            try {
                const raw = html.slice(start, end).trim();
                const data = JSON.parse(raw) as Record<string, unknown>;
                return (data.__DEFAULT_SCOPE__ ?? data) as Record<string, unknown>;
            } catch {
                // fall through
            }
        }
    }

    const sigiMarker = 'id="SIGI_STATE"';
    const sidx = html.indexOf(sigiMarker);
    if (sidx >= 0) {
        const start = html.indexOf('>', sidx) + 1;
        const end = html.indexOf('</script>', start);
        if (start > 0 && end > start) {
            try {
                return JSON.parse(html.slice(start, end).trim()) as Record<string, unknown>;
            } catch {
                return null;
            }
        }
    }
    return null;
}
