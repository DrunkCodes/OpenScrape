/**
 * Enrich search/list videos with full engagement (video page) and optional account details.
 */

import type { TikTokClient } from './tiktokClient.js';
import { TIKTOK_WEB_BASE, USER_DETAIL_PATH } from './constants.js';
import {
    extractUniversalData,
    findItemStruct,
    parseOneItem,
    parseUserDetail,
    type TikTokUser,
    type TikTokVideo,
} from './parse.js';
import { ENRICH_CONCURRENCY, mapWithConcurrency } from './concurrency.js';

export interface AccountDetails {
    userId: string | null;
    uniqueId: string | null;
    nickname: string | null;
    signature: string | null;
    verified: boolean | null;
    followerCount: number | null;
    followingCount: number | null;
    heartCount: number | null;
    videoCount: number | null;
    avatarUrl: string | null;
    profileUrl: string | null;
    profileRegion: string | null;
}

export interface EnrichedVideo extends TikTokVideo {
    engagementFetched?: boolean;
    accountDetailsFetched?: boolean;
    account?: AccountDetails | null;
}

function userToAccount(u: TikTokUser): AccountDetails {
    return {
        userId: u.id,
        uniqueId: u.uniqueId,
        nickname: u.nickname,
        signature: u.signature,
        verified: u.verified,
        followerCount: u.followerCount,
        followingCount: u.followingCount,
        heartCount: u.heartCount,
        videoCount: u.videoCount,
        avatarUrl: u.avatarUrl,
        profileUrl: u.url,
        profileRegion: u.region,
    };
}

/** Full engagement from video page rehydration (HTTP). */
export async function fetchVideoEngagement(
    client: TikTokClient,
    video: TikTokVideo,
): Promise<TikTokVideo | null> {
    const url =
        video.url ||
        (video.author
            ? `${TIKTOK_WEB_BASE}/@${video.author}/video/${video.id}`
            : `${TIKTOK_WEB_BASE}/video/${video.id}`);
    try {
        const html = await client.getHtml(url, url);
        const scope = extractUniversalData(html);
        if (!scope) return null;
        const item = findItemStruct(scope);
        if (!item) return null;
        const full = parseOneItem(item, {
            searchQuery: video.searchQuery,
            source: 'engagement_rehydration',
        });
        if (!full) return null;
        // Preserve search query + original id
        full.searchQuery = video.searchQuery ?? full.searchQuery;
        full.id = full.id || video.id;
        return full;
    } catch {
        return null;
    }
}

export async function fetchAccountDetails(
    client: TikTokClient,
    username: string,
): Promise<AccountDetails | null> {
    const uniqueId = username.replace(/^@/, '').trim();
    if (!uniqueId) return null;
    try {
        const payload = await client.getJson(USER_DETAIL_PATH, {
            params: client.baseParams({ uniqueId }),
            referer: `${TIKTOK_WEB_BASE}/@${uniqueId}`,
            sign: true,
        });
        let user = parseUserDetail(payload);
        if (!user) {
            const html = await client.getHtml(
                `${TIKTOK_WEB_BASE}/@${uniqueId}`,
                `${TIKTOK_WEB_BASE}/@${uniqueId}`,
            );
            const scope = extractUniversalData(html);
            // walk for userInfo
            if (scope) {
                const ui =
                    (scope as Record<string, unknown>)['webapp.user-detail'] ||
                    scope;
                user = parseUserDetail(ui as Record<string, unknown>);
                if (!user) {
                    user = parseUserDetail({ userInfo: ui as Record<string, unknown> });
                }
            }
        }
        return user ? userToAccount(user) : null;
    } catch {
        return null;
    }
}

/**
 * Enrich a batch of videos.
 * - engagement (default): hydrate each video page for full stats
 * - accountDetails: fetch author profiles (deduped by username)
 */
export async function enrichVideos(
    client: TikTokClient,
    videos: TikTokVideo[],
    options: {
        fetchEngagement?: boolean;
        fetchAccountDetails?: boolean;
        concurrency?: number;
        log?: (msg: string) => void;
    } = {},
): Promise<EnrichedVideo[]> {
    const fetchEngagement = options.fetchEngagement !== false;
    const fetchAccount = options.fetchAccountDetails === true;
    const concurrency = options.concurrency ?? ENRICH_CONCURRENCY;
    const log = options.log;

    if (!videos.length) return [];

    // Account cache by username
    const accountCache = new Map<string, AccountDetails | null>();

    if (fetchAccount) {
        const authors = [
            ...new Set(videos.map((v) => v.author).filter(Boolean) as string[]),
        ];
        log?.(`Fetching account details for ${authors.length} author(s)…`);
        await mapWithConcurrency(authors, concurrency, async (author) => {
            const acc = await fetchAccountDetails(client, author);
            accountCache.set(author.toLowerCase(), acc);
        });
    }

    if (!fetchEngagement) {
        return videos.map((v) => ({
            ...v,
            engagementFetched: false,
            accountDetailsFetched: fetchAccount,
            account: v.author
                ? accountCache.get(v.author.toLowerCase()) ?? null
                : null,
        }));
    }

    log?.(`Fetching engagement details for ${videos.length} video(s)…`);
    const enriched = await mapWithConcurrency(videos, concurrency, async (video) => {
        const full = await fetchVideoEngagement(client, video);
        const merged: EnrichedVideo = full
            ? {
                  ...video,
                  ...full,
                  searchQuery: video.searchQuery ?? full.searchQuery,
                  source: video.source,
                  engagementFetched: true,
              }
            : {
                  ...video,
                  engagementFetched: false,
              };

        if (fetchAccount && merged.author) {
            merged.account =
                accountCache.get(merged.author.toLowerCase()) ?? null;
            merged.accountDetailsFetched = true;
            // fill author fields from account if missing
            if (merged.account) {
                if (!merged.authorNickname && merged.account.nickname) {
                    merged.authorNickname = merged.account.nickname;
                }
                if (!merged.authorId && merged.account.userId) {
                    merged.authorId = merged.account.userId;
                }
            }
        } else {
            merged.accountDetailsFetched = false;
            merged.account = null;
        }
        return merged;
    });

    return enriched;
}
