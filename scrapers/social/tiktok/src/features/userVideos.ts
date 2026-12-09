import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import {
    extractUniversalData,
    parseItemList,
    parseOneItem,
    type TikTokVideo,
} from '../utils/parse.js';
import { mapVideo, passesVideoFilters } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { normalizeUsername } from '../utils/urlParse.js';
import { ENRICH_CONCURRENCY, SESSION_TASK_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { enrichVideos } from '../utils/enrichVideo.js';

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
 * Creator video grids — usernames in parallel; browser work serialized; HTTP fallback free.
 */
export async function runUserVideos(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const users = [
        ...(input.videoUsernames ?? []),
        ...(input.accountUsernames ?? []),
        ...(input.usernames ?? []),
    ]
        .map(normalizeUsername)
        .filter(Boolean);
    const uniqueUsers = [...new Set(users.map((u) => u.toLowerCase()))];
    // restore display casing from first occurrence
    const display = new Map<string, string>();
    for (const u of users) {
        const k = u.toLowerCase();
        if (!display.has(k)) display.set(k, u);
    }
    if (!uniqueUsers.length) {
        ctx.log.warning(LogMessages.userVideosSkip);
        return;
    }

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
    let saved = 0;
    const tokenSession = ctx.tokenSession;

    ctx.log.info(
        `Creator Videos: ${uniqueUsers.length} profile(s), up to ${SESSION_TASK_CONCURRENCY} in parallel`,
    );

    await mapWithConcurrency(uniqueUsers, SESSION_TASK_CONCURRENCY, async (key) => {
        if (!(await state.canContinue(maxItems))) return;
        const username = display.get(key) ?? key;
        ctx.log.info(LogMessages.userVideosStart(username, limit));

        const videos: TikTokVideo[] = [];
        const seen = new Set<string>();

        try {
            if (tokenSession) {
                const batch = await tokenSession.userVideos(username, limit);
                for (const v of batch) {
                    if (seen.has(v.id)) continue;
                    seen.add(v.id);
                    videos.push(v);
                }
            }

            if (!videos.length) {
                const html = await client.getHtml(
                    `https://www.tiktok.com/@${username}`,
                    `https://www.tiktok.com/@${username}`,
                );
                const scope = extractUniversalData(html);
                if (scope) walkItemLists(scope, videos, limit);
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
                });
            }

            let position = 0;
            for (const video of enriched) {
                if (!(await state.canContinue(maxItems))) return;
                if (
                    !passesVideoFilters(
                        { playCount: video.playCount, createTime: video.createTime },
                        { minPlays, publishedWithin },
                    )
                ) {
                    continue;
                }
                position += 1;
                const record = mapVideo(video, region, 'user', position, {
                    username,
                });
                const ok = await ctx.pushData(record, `uv:${username}:${video.id}`);
                if (!ok) return;
                saved += 1;
            }

            if (!videos.length) {
                ctx.log.warning(LogMessages.userVideosEmpty(username));
            } else {
                ctx.log.info(LogMessages.userVideosFound(username, videos.length));
            }
        } catch (err) {
            ctx.log.warning(`User videos @${username}: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.userVideosDone(saved));
}
