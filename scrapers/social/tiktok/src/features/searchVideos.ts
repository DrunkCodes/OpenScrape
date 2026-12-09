import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import type { TikTokVideo } from '../utils/parse.js';
import { mapVideo } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { resolveTagsForKeyword } from '../utils/keywordTags.js';
import { enrichVideos, type EnrichedVideo } from '../utils/enrichVideo.js';
import { passesVideoFilters } from '../utils/mapping.js';
import {
    ENRICH_CONCURRENCY,
    KEYWORD_CONCURRENCY,
    mapWithConcurrency,
} from '../utils/concurrency.js';

/**
 * Keyword video search — keywords run in parallel (session work is serialized).
 * Each matching video is enriched and streamed to the dataset immediately.
 */
export async function runSearchVideos(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const keywords = (
        input.videoKeywords?.length ? input.videoKeywords : input.searchKeywords ?? []
    )
        .map((k) => k.trim())
        .filter(Boolean);
    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchVideosSkip);
        return;
    }

    const region = (input.region ?? 'US').toUpperCase();
    const perQuery = Math.min(
        Math.max(input.videoMaxResults ?? input.searchMaxResults ?? 20, 1),
        100,
    );
    const fetchEngagement = input.videoKeywordFetchEngagement !== false;
    const fetchAccount = input.videoKeywordFetchAccountDetails === true;
    const tryClassic = input.tryClassicSearchApi === true;
    const minPlays = input.videoKeywordMinPlays ?? input.videoMinPlays ?? 0;
    const publishedWithin =
        input.videoKeywordPublishedWithin ?? input.videoPublishedWithin ?? 'any';
    const tokenSession = ctx.tokenSession;

    let saved = 0;
    const globalSeen = new Set<string>();

    ctx.log.info(
        `Videos: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel` +
            (fetchEngagement ? ', engagement ON' : '') +
            (fetchAccount ? ', account details ON' : ''),
    );

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.searchVideosStart(keyword, perQuery));

        try {
            const resolved = await resolveTagsForKeyword(client, keyword, {
                maxTags: 5,
                useSuggestions: true,
            });
            let batch: TikTokVideo[] = [];
            let strategy = 'none';

            if (tokenSession) {
                const result = await tokenSession.searchVideos(keyword, perQuery, {
                    preferredTags: resolved.tags,
                    tryClassicSearch: tryClassic,
                });
                batch = result.videos;
                strategy = result.strategy;
            }

            for (const v of batch) {
                v.searchQuery = keyword;
            }

            // Dedupe across parallel keyword workers
            const unique: TikTokVideo[] = [];
            for (const v of batch) {
                if (globalSeen.has(v.id)) continue;
                globalSeen.add(v.id);
                unique.push(v);
            }

            let enriched: EnrichedVideo[] = unique;
            if (unique.length && (fetchEngagement || fetchAccount)) {
                enriched = await enrichVideos(client, unique, {
                    fetchEngagement,
                    fetchAccountDetails: fetchAccount,
                    concurrency: ENRICH_CONCURRENCY,
                    log: undefined,
                });
                const engOk = enriched.filter((e) => e.engagementFetched).length;
                const accOk = enriched.filter((e) => e.accountDetailsFetched && e.account).length;
                ctx.log.info(
                    LogMessages.enrichmentDone(
                        engOk,
                        enriched.length,
                        fetchAccount ? accOk : undefined,
                    ),
                );
            }

            let position = 0;
            let keywordSaved = 0;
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
                const record = mapVideo(video, region, 'keyword', position, {
                    searchStrategy: strategy,
                });
                const ok = await ctx.pushData(record, `sv:${video.id}`);
                if (!ok) return;
                saved += 1;
                keywordSaved += 1;
            }

            if (keywordSaved) ctx.log.info(LogMessages.searchVideosFound(keywordSaved, keyword));
            else ctx.log.warning(LogMessages.searchVideosEmpty(keyword));
        } catch (err) {
            ctx.log.warning(`Video search "${keyword}": ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.searchVideosDone(saved));
}
