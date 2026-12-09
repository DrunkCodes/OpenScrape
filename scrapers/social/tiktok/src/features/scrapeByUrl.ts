import type { ActorInput, HashtagRecord, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import { CHALLENGE_DETAIL_PATH, USER_DETAIL_PATH } from '../utils/constants.js';
import {
    extractUniversalData,
    findItemStruct,
    findUserStruct,
    parseOneItem,
    parseUserDetail,
} from '../utils/parse.js';
import { mapUser, mapVideo, nowIso } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { parseTikTokUrl } from '../utils/urlParse.js';

/**
 * Auto-detect TikTok URL type and scrape:
 *   video → page rehydration (HTTP)
 *   user  → user/detail (HTTP) + HTML fallback
 *   tag   → challenge/detail (HTTP) + optional Chromium videos
 */
export async function runScrapeByUrl(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }

    const region = (input.region ?? 'US').toUpperCase();
    let saved = 0;
    const tokenSession = ctx.tokenSession;

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.scrapeStart(rawUrl));
        const parsed = parseTikTokUrl(rawUrl);

        try {
            if (parsed.kind === 'video' && parsed.videoId) {
                const html = await client.getHtml(parsed.url, parsed.url);
                const scope = extractUniversalData(html);
                const item = scope ? findItemStruct(scope) : null;
                const video = item ? parseOneItem(item, { source: 'scrape_url' }) : null;
                if (!video) {
                    ctx.log.warning(LogMessages.scrapeUnknown(rawUrl));
                    return;
                }
                const record = mapVideo(video, region, 'scrape', index + 1);
                const ok = await ctx.pushData(record, `su:v:${video.id}`);
                if (ok) saved += 1;
                return;
            }

            if (parsed.kind === 'user' && parsed.username) {
                let user = null as ReturnType<typeof parseUserDetail>;
                try {
                    const payload = await client.getJson(USER_DETAIL_PATH, {
                        params: client.baseParams({ uniqueId: parsed.username }),
                        referer: parsed.url,
                        sign: true,
                    });
                    user = parseUserDetail(payload);
                } catch {
                    /* HTML fallback */
                }
                if (!user) {
                    const html = await client.getHtml(parsed.url, parsed.url);
                    const scope = extractUniversalData(html);
                    const u = scope ? findUserStruct(scope) : null;
                    if (u) {
                        user = parseUserDetail(
                            u.user
                                ? (u as Record<string, unknown>)
                                : {
                                      userInfo: {
                                          user: u,
                                          stats: (u as Record<string, unknown>).stats,
                                      },
                                  },
                        );
                        if (!user) user = parseUserDetail({ userInfo: u });
                    }
                }
                if (!user) {
                    ctx.log.warning(LogMessages.scrapeUnknown(rawUrl));
                    return;
                }
                const record = mapUser(user, region);
                const ok = await ctx.pushData(record, `su:u:${user.uniqueId.toLowerCase()}`);
                if (ok) saved += 1;
                return;
            }

            if (parsed.kind === 'hashtag' && parsed.hashtag) {
                const tag = parsed.hashtag.replace(/^#/, '');
                let challengeMeta: Record<string, unknown> | null = null;
                try {
                    challengeMeta = await client.getJson(CHALLENGE_DETAIL_PATH, {
                        params: client.baseParams({
                            challengeName: tag,
                            language: 'en',
                        }),
                        referer: parsed.url,
                        sign: true,
                    });
                } catch {
                    /* soft */
                }
                const challengeInfo =
                    (challengeMeta?.challengeInfo as Record<string, unknown>) || {};
                const challenge =
                    (challengeInfo.challenge as Record<string, unknown>) || {};
                const stats = (challengeInfo.stats as Record<string, unknown>) || {};

                const hashtagRecord: HashtagRecord = {
                    featureType: 'hashtag',
                    region,
                    scrapedAt: nowIso(),
                    url: parsed.url,
                    hashtagId: challenge.id != null ? String(challenge.id) : null,
                    name: String(challenge.title ?? tag),
                    views: stats.viewCount != null ? Number(stats.viewCount) : null,
                    videoCount: stats.videoCount != null ? Number(stats.videoCount) : null,
                    description: challenge.desc != null ? String(challenge.desc) : null,
                    coverUrl: null,
                };
                const ok = await ctx.pushData(hashtagRecord, `su:h:${tag.toLowerCase()}`);
                if (ok) saved += 1;

                if (tokenSession) {
                    const { videos } = await tokenSession.searchVideos(tag, 12, {
                        preferredTags: [tag],
                    });
                    let position = 0;
                    for (const video of videos) {
                        if (!(await state.canContinue(maxItems))) break;
                        position += 1;
                        video.searchQuery = `#${tag}`;
                        const rec = mapVideo(video, region, 'hashtag', position, {
                            searchStrategy: `tag:${tag}`,
                        });
                        const vok = await ctx.pushData(rec, `su:hv:${tag}:${video.id}`);
                        if (!vok) break;
                        saved += 1;
                    }
                }
                return;
            }

            ctx.log.warning(LogMessages.scrapeUnknown(rawUrl));
        } catch (err) {
            ctx.log.warning(`Scrape URL failed: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.scrapeDone(saved));
}
