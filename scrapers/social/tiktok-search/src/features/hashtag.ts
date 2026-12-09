import type { ActorInput, HashtagRecord, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import { CHALLENGE_DETAIL_PATH } from '../utils/constants.js';
import { mapVideo, nowIso } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { normalizeHashtag } from '../utils/urlParse.js';
import { enrichVideos, type EnrichedVideo } from '../utils/enrichVideo.js';
import {
    ENRICH_CONCURRENCY,
    HASHTAG_CONCURRENCY,
    mapWithConcurrency,
} from '../utils/concurrency.js';

/**
 * Specific hashtags: meta in parallel; optional videos via shared session (serialized).
 */
export async function runHashtag(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const tags = (input.hashtags ?? []).map(normalizeHashtag).filter(Boolean);
    if (!tags.length) {
        ctx.log.warning(LogMessages.hashtagSkip);
        return;
    }

    const region = (input.region ?? 'US').toUpperCase();
    const fetchVideos = input.hashtagFetchVideos !== false;
    const fetchEngagement = input.hashtagFetchEngagement !== false;
    const fetchAccount = input.hashtagFetchAccountDetails === true;
    const maxVideos = fetchVideos
        ? Math.min(Math.max(input.hashtagMaxVideos ?? 20, 1), 50)
        : 0;
    let saved = 0;
    const tokenSession = ctx.tokenSession;

    ctx.log.info(
        `Hashtags: ${tags.length} tag(s), up to ${HASHTAG_CONCURRENCY} in parallel` +
            (fetchVideos ? ', videos ON' : '') +
            (fetchVideos && fetchEngagement ? ', engagement ON' : '') +
            (fetchVideos && fetchAccount ? ', account details ON' : ''),
    );

    await mapWithConcurrency(tags, HASHTAG_CONCURRENCY, async (tag) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.hashtagStart(tag));

        try {
            const detailParams = client.baseParams({
                challengeName: tag,
                language: 'en',
            });
            let challengeMeta: Record<string, unknown> | null = null;
            try {
                challengeMeta = await client.getJson(CHALLENGE_DETAIL_PATH, {
                    params: detailParams,
                    referer: `https://www.tiktok.com/tag/${encodeURIComponent(tag)}`,
                    sign: true,
                });
            } catch {
                /* soft-fail */
            }

            const challengeInfo =
                (challengeMeta?.challengeInfo as Record<string, unknown>) ||
                (challengeMeta?.challenge as Record<string, unknown>) ||
                {};
            const challenge =
                (challengeInfo.challenge as Record<string, unknown>) ||
                (challengeMeta?.challengeInfo as Record<string, unknown>) ||
                challengeInfo;
            const stats = (challengeInfo.stats as Record<string, unknown>) || {};

            const hashtagRecord: HashtagRecord = {
                featureType: 'hashtag',
                region,
                scrapedAt: nowIso(),
                url: `https://www.tiktok.com/tag/${encodeURIComponent(tag)}`,
                hashtagId: challenge.id != null ? String(challenge.id) : null,
                name: String(challenge.title ?? challenge.chaName ?? tag),
                views:
                    stats.viewCount != null
                        ? Number(stats.viewCount)
                        : stats.videoCount != null
                          ? Number(stats.videoCount)
                          : null,
                videoCount: stats.videoCount != null ? Number(stats.videoCount) : null,
                description: challenge.desc != null ? String(challenge.desc) : null,
                coverUrl:
                    typeof challenge.coverLarger === 'string'
                        ? challenge.coverLarger
                        : typeof challenge.profileLarger === 'string'
                          ? challenge.profileLarger
                          : null,
            };
            if (input.includeRaw && challengeMeta) {
                hashtagRecord.rawData = challengeMeta;
            }
            if (await state.canContinue(maxItems)) {
                const ok = await ctx.pushData(hashtagRecord, `ht:${tag.toLowerCase()}`);
                if (ok) saved += 1;
                else return;
            }

            if (fetchVideos && tokenSession && maxVideos > 0) {
                try {
                    const { videos } = await tokenSession.searchVideos(tag, maxVideos, {
                        preferredTags: [tag],
                    });
                    for (const v of videos) {
                        v.searchQuery = `#${tag}`;
                    }

                    let enriched: EnrichedVideo[] = videos;
                    if (videos.length && (fetchEngagement || fetchAccount)) {
                        enriched = await enrichVideos(client, videos, {
                            fetchEngagement,
                            fetchAccountDetails: fetchAccount,
                            concurrency: ENRICH_CONCURRENCY,
                            log: undefined,
                        });
                        const engOk = enriched.filter((e) => e.engagementFetched).length;
                        const accOk = enriched.filter(
                            (e) => e.accountDetailsFetched && e.account,
                        ).length;
                        ctx.log.info(
                            LogMessages.enrichmentDone(
                                engOk,
                                enriched.length,
                                fetchAccount ? accOk : undefined,
                            ),
                        );
                    }

                    let position = 0;
                    for (const video of enriched) {
                        if (!(await state.canContinue(maxItems))) return;
                        position += 1;
                        video.searchQuery = `#${tag}`;
                        const record = mapVideo(video, region, 'hashtag', position, {
                            searchStrategy: `tag:${tag}`, // product-safe label
                        });
                        record.searchQuery = `#${tag}`;
                        const ok = await ctx.pushData(record, `hv:${tag}:${video.id}`);
                        if (!ok) return;
                        saved += 1;
                    }
                    if (enriched.length) {
                        ctx.log.info(LogMessages.hashtagVideos(tag, enriched.length));
                    }
                } catch (err) {
                    ctx.log.warning(`Hashtag videos #${tag}: ${safeErrorMessage(err)}`);
                }
            } else if (fetchVideos && !tokenSession) {
                ctx.log.warning(LogMessages.hashtagVideosUnavailable(tag));
            }
        } catch (err) {
            ctx.log.warning(`Hashtag #${tag}: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.hashtagDone(saved));
}
