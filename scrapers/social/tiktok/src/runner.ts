import type { ActorInput, DatasetRecord, RunActorResult, RunContext } from './types.js';
import type { TikTokClient } from './utils/tiktokClient.js';
import { normalizeInput } from './normalizeInput.js';
import { publicSearchStrategy } from './utils/mapping.js';
import { runSearchSuggestions } from './features/searchSuggestions.js';
import { runSearchVideos } from './features/searchVideos.js';
import { runDiscover } from './features/discover.js';
import { runVideoDetails } from './features/videoDetails.js';
import { runRelatedVideos } from './features/relatedVideos.js';
import { runUserProfile } from './features/userProfile.js';
import { runUserVideos } from './features/userVideos.js';
import { runHashtag } from './features/hashtag.js';
import { runComments } from './features/comments.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import {
    DETAIL_CONCURRENCY,
    ENRICH_CONCURRENCY,
    KEYWORD_CONCURRENCY,
} from './utils/concurrency.js';
import { TikTokRunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';
import { needsSignedSession, TokenSessionManager } from './utils/tokenSession.js';
import { readProxyEnv } from './utils/proxy.js';

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * Public dataset shape: strip collection-channel fields (e.g. chromium_xhr)
 * so buyers never see how rows were obtained.
 */
function finalizeRecord(record: DatasetRecord, includeRaw: boolean): DatasetRecord {
    const copy = { ...record } as DatasetRecord & {
        rawData?: unknown;
        source?: unknown;
        searchStrategy?: string | null;
    };

    if (!includeRaw && 'rawData' in copy) delete copy.rawData;

    // Never expose internal collection channel (chromium_xhr, page_rehydration, …)
    if ('source' in copy) delete copy.source;

    // Keep only product-safe strategy labels (e.g. tag:cooking)
    if ('searchStrategy' in copy) {
        copy.searchStrategy = publicSearchStrategy(
            typeof copy.searchStrategy === 'string' ? copy.searchStrategy : null,
        );
    }

    return copy;
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableSuggestions) features.push('suggestions');
    if (input.enableVideoKeyword || input.enableVideoSearch) features.push('videos:keyword');
    if (input.enableVideoUrl || input.enableVideoDetails) features.push('videos:url');
    if (input.enableVideoRelated || input.enableRelatedVideos) features.push('videos:related');
    if (input.enableVideoUser || input.enableUserVideos) features.push('videos:user');
    if (input.enableAccounts) features.push('accounts');
    if (input.enableTrends) {
        const mode = input.trendsMode ?? 'discover';
        if (mode === 'all' || mode === 'discover') features.push('trends:discover');
        if (mode === 'all' || mode === 'hashtag') features.push('trends:hashtag');
    }
    if (input.enableComments) {
        features.push(
            input.commentsFromSearchResults ? 'comments:from_run_videos' : 'comments',
        );
    }
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error(
            'No features enabled. Turn on Keyword videos, Videos by URL, Related, Creator grids, Search or discover creators, Trends, Comments, Suggestions, or Scrape by URL.',
        );
    }

    if (input.enableVideoKeyword || input.enableVideoSearch) {
        if (!(input.videoKeywords?.length || input.searchKeywords?.length)) {
            throw new Error('Keyword videos needs videoKeywords.');
        }
    }
    if (input.enableVideoUrl || input.enableVideoDetails) {
        if (!(input.videoUrls?.length || input.videoIds?.length)) {
            throw new Error('Videos by URL needs videoUrls or videoIds.');
        }
    }
    if (input.enableVideoRelated || input.enableRelatedVideos) {
        if (
            !(
                input.relatedVideoUrls?.length ||
                input.relatedVideoIds?.length ||
                input.videoUrls?.length
            )
        ) {
            throw new Error('Related videos needs relatedVideoUrls or videoUrls.');
        }
    }
    if (input.enableVideoUser || input.enableUserVideos) {
        if (!(input.videoUsernames?.length || input.usernames?.length)) {
            throw new Error('Creator video grids needs videoUsernames.');
        }
    }

    if (input.enableAccounts) {
        if (input.accountMode === 'keyword') {
            if (!input.accountKeywords?.length) {
                throw new Error('Search or discover creators (keyword mode) needs accountKeywords.');
            }
        } else if (
            !(
                input.accountUsernames?.length ||
                input.usernames?.length ||
                input.accountUrls?.length ||
                input.accountKeywords?.length
            )
        ) {
            throw new Error(
                'Search or discover creators needs accountUsernames, accountUrls, or accountKeywords.',
            );
        }
    }

    if (input.enableTrends) {
        const mode = input.trendsMode ?? 'discover';
        if (mode === 'hashtag' && !input.hashtags?.length) {
            throw new Error('Trends (hashtag mode) needs hashtags.');
        }
    }

    if (input.enableSuggestions && !(input.suggestionKeywords?.length || input.videoKeywords?.length || input.searchKeywords?.length)) {
        throw new Error('Suggestions needs keywords (suggestionKeywords or videoKeywords).');
    }

    if (input.enableComments) {
        if (
            !(
                input.commentKeywords?.length ||
                input.commentVideoUrls?.length ||
                input.commentVideoIds?.length ||
                input.commentsFromSearchResults
            )
        ) {
            throw new Error(
                'Comments needs commentKeywords, commentVideoUrls/IDs, or “also comment on run-collected videos”.',
            );
        }
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls?.length) {
        throw new Error('Scrape by URL needs scrapeUrls.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: TikTokClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const region = (input.region ?? 'US').toUpperCase();
    client.setRegion(region);

    // Soft safety ceiling only; primary volume control is per-feature limits in the UI.
    const maxItems = Math.min(Math.max(input.maxItems ?? 1_000_000, 1), 1_000_000);
    const state = new TikTokRunState();
    const includeRaw = input.includeRaw === true;

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(
        LogMessages.parallelMode(
            Math.max(KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, ENRICH_CONCURRENCY),
        ),
    );
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    let tokenSession: TokenSessionManager | undefined;
    if (needsSignedSession(input)) {
        const seeds =
            input.videoKeywords?.length
                ? input.videoKeywords
                : input.searchKeywords?.length
                  ? input.searchKeywords
                  : input.hashtags?.length
                    ? input.hashtags
                    : input.accountKeywords?.length
                      ? input.accountKeywords
                      : input.accountUsernames?.length
                        ? input.accountUsernames
                        : ['cooking'];
        const seedVideo =
            input.videoUrls?.[0] ||
            input.relatedVideoUrls?.[0] ||
            'https://www.tiktok.com/@bankofcyprusofficial/video/7623409201200598294';

        const debugInternal = process.env.TIKTOK_DEBUG === '1';
        tokenSession = new TokenSessionManager({
            client,
            proxyConfig: readProxyEnv(),
            region,
            seedKeywords: seeds.slice(0, 3),
            seedVideoUrl: seedVideo,
            maxBootstrapAttempts: 2,
            writeDebug: debugInternal,
            // Internal session logs stay off unless TIKTOK_DEBUG=1
            log: debugInternal ? (m) => log.info(m) : () => undefined,
        });

        log.info(LogMessages.sessionPreparing);
        const probe = process.env.TIKTOK_PROBE_ENDPOINTS === '1';
        const report = await tokenSession.bootstrap({ probeOtherEndpoints: probe });
        if (report.ok) {
            log.info(LogMessages.sessionReady);
        } else {
            log.warning(LogMessages.sessionRetry);
        }
    }

    const previousExit = { tokenSession };

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const finalized = finalizeRecord(record, includeRaw);

            // Track videos for commentsFromSearchResults (any videoSource)
            if (
                finalized.featureType === 'video' ||
                finalized.featureType === 'search_video' ||
                finalized.featureType === 'video_details' ||
                finalized.featureType === 'related_video' ||
                finalized.featureType === 'user_video'
            ) {
                const vid = (finalized as { videoId?: string }).videoId;
                const vurl = (finalized as { url?: string }).url;
                if (vid) await state.noteCollectedVideo(vid, vurl || `https://www.tiktok.com/video/${vid}`);
            }

            // Stream to dataset first (never buffer full run in RAM).
            // On PPE, pushData returns false when the user's spend cap is hit.
            const shouldContinue = await pushData(finalized);

            // Fire-and-forget webhook so parallel workers are not blocked on latency
            if (shouldContinue && input.webhookUrl) {
                void sendWebhook(
                    finalized,
                    input.webhookUrl,
                    input.webhookFormat ?? 'json',
                    log.warning,
                );
            }

            if (!shouldContinue) {
                const newlyReached = await state.markSpendingLimitReached();
                if (newlyReached) log.info(LogMessages.spendingLimitReached);
                return false;
            }
            // Keep workers aligned with maxItems / spending stop
            return state.canContinue(maxItems);
        },
        log,
        tokenSession,
    };

    // Order: light HTTP first, then session-heavy. Stop early on spend/maxItems.
    if (input.enableSuggestions && (await state.canContinue(maxItems))) {
        await runSearchSuggestions(input, client, ctx, state, maxItems);
    }
    if (
        input.enableTrends &&
        (input.trendsMode === 'discover' || input.trendsMode === 'all') &&
        (await state.canContinue(maxItems))
    ) {
        await runDiscover(input, client, ctx, state, maxItems);
    }
    if (
        (input.enableVideoKeyword || input.enableVideoSearch) &&
        (await state.canContinue(maxItems))
    ) {
        await runSearchVideos(input, client, ctx, state, maxItems);
    }
    if (
        (input.enableVideoUrl || input.enableVideoDetails) &&
        (await state.canContinue(maxItems))
    ) {
        await runVideoDetails(input, client, ctx, state, maxItems);
    }
    if (
        (input.enableVideoRelated || input.enableRelatedVideos) &&
        (await state.canContinue(maxItems))
    ) {
        await runRelatedVideos(input, client, ctx, state, maxItems);
    }
    if (
        (input.enableVideoUser || input.enableUserVideos) &&
        (await state.canContinue(maxItems))
    ) {
        await runUserVideos(input, client, ctx, state, maxItems);
    }
    if (input.enableAccounts && (await state.canContinue(maxItems))) {
        await runUserProfile(input, client, ctx, state, maxItems);
        if (input.accountFetchRecentVideos && (await state.canContinue(maxItems))) {
            await runUserVideos(input, client, ctx, state, maxItems);
        }
    }
    if (
        input.enableTrends &&
        (input.trendsMode === 'hashtag' || input.trendsMode === 'all') &&
        (await state.canContinue(maxItems))
    ) {
        await runHashtag(input, client, ctx, state, maxItems);
    }
    if (input.enableComments && (await state.canContinue(maxItems))) {
        await runComments(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    await previousExit.tokenSession?.dispose();

    return {
        spendingLimitReached: await state.isSpendingLimitReached(),
        totalPushed,
    };
}
