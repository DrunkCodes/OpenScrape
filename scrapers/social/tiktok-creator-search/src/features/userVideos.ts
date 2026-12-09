import type { ActorInput, RunContext, VideoRecord } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import {
    extractUniversalData,
    parseItemList,
    parseOneItem,
    type TikTokVideo,
} from '../utils/parse.js';
import { mapVideo, passesVideoFilters } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { ENRICH_CONCURRENCY } from '../utils/concurrency.js';
import { enrichVideos } from '../utils/enrichVideo.js';
import type { TokenSessionManager } from '../utils/tokenSession.js';

function walkItemLists(obj: unknown, out: TikTokVideo[], limit: number, depth = 0): void {
    if (depth > 12 || out.length >= limit || obj == null) return;
    if (Array.isArray(obj)) {
        if (
            obj.length &&
            typeof obj[0] === 'object' &&
            obj[0] &&
            ('id' in (obj[0] as object) || 'aweme_id' in (obj[0] as object))
        ) {
            for (const item of obj) {
                if (!item || typeof item !== 'object') continue;
                const v = parseOneItem(item as Record<string, unknown>, { source: 'user_page' });
                if (v) out.push(v);
                if (out.length >= limit) return;
            }
            return;
        }
        for (const v of obj) walkItemLists(v, out, limit, depth + 1);
        return;
    }
    if (typeof obj === 'object') {
        const rec = obj as Record<string, unknown>;
        if (Array.isArray(rec.itemList) || Array.isArray(rec.item_list)) {
            for (const v of parseItemList(rec, { limit, source: 'user_page' })) {
                out.push(v);
                if (out.length >= limit) return;
            }
        }
        for (const v of Object.values(rec)) walkItemLists(v, out, limit, depth + 1);
    }
}

/**
 * Fetch recent videos for ONE creator and return them as mapped video rows.
 * Used inline by the creator profile step so the videos are embedded
 * in the single creator dataset row (not pushed as separate rows).
 */
export async function fetchUserVideos(
    input: ActorInput,
    client: TikTokClient,
    username: string,
    tokenSession: TokenSessionManager | undefined,
    log: RunContext['log'],
): Promise<VideoRecord[]> {
    const region = (input.region ?? 'US').toUpperCase();
    const limit = Math.min(
        Math.max(
            input.accountRecentVideosMax ??
                input.videoUserMaxResults ??
                input.userMaxVideos ??
                20,
            1,
        ),
        50,
    );

    const videos: TikTokVideo[] = [];
    const seen = new Set<string>();

    try {
        // Try HTTP rehydration first — this is truly parallel (no session bottleneck).
        const html = await client.getHtml(
            `https://www.tiktok.com/@${username}`,
            `https://www.tiktok.com/@${username}`,
        );
        const scope = extractUniversalData(html);
        if (scope) walkItemLists(scope, videos, limit);

        // Fall back to Chromium session (serialized) when rehydration yields nothing.
        if (!videos.length && tokenSession) {
            const batch = await tokenSession.userVideos(username, limit);
            for (const v of batch) {
                if (seen.has(v.id)) continue;
                seen.add(v.id);
                videos.push(v);
            }
        }

        const fetchEngagement = input.videoUserFetchEngagement !== false;
        const fetchAccount = input.videoUserFetchAccountDetails === true;
        const minPlays = input.videoUserMinPlays ?? input.videoMinPlays ?? 0;
        const publishedWithin =
            input.videoUserPublishedWithin ?? input.videoPublishedWithin ?? 'any';

        let enriched = videos;
        if (videos.length && (fetchEngagement || fetchAccount)) {
            enriched = await enrichVideos(client, videos, {
                fetchEngagement,
                fetchAccountDetails: fetchAccount,
                concurrency: ENRICH_CONCURRENCY,
                log: (m) => log.warning(m),
            });
        }

        const out: VideoRecord[] = [];
        let position = 0;
        for (const video of enriched) {
            if (
                !passesVideoFilters(
                    { playCount: video.playCount, createTime: video.createTime },
                    { minPlays, publishedWithin },
                )
            ) {
                continue;
            }
            position += 1;
            out.push(mapVideo(video, region, 'user', position, { username }));
        }

        if (!videos.length) {
            log.warning(LogMessages.userVideosEmpty(username));
        } else {
            log.info(LogMessages.userVideosFound(username, videos.length));
        }
        return out;
    } catch (err) {
        log.warning(`User videos @${username}: ${safeErrorMessage(err)}`);
        return [];
    }
}
