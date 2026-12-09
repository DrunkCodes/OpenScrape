import type { ActorInput, DatasetRecord, RunActorResult, RunContext } from './types.js';
import type { TikTokClient } from './utils/tiktokClient.js';
import { normalizeInput } from './normalizeInput.js';
import { publicSearchStrategy } from './utils/mapping.js';
import { runComments } from './features/comments.js';
import { runEnrichCommenters } from './features/enrichCommenters.js';
import { LogMessages } from './utils/actorLog.js';
import { TikTokRunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';
import { needsSignedSession, TokenSessionManager } from './utils/tokenSession.js';
import { readProxyEnv } from './utils/proxy.js';

/** Strip internal collection-channel fields so buyers never see how rows were obtained. */
function finalizeRecord(record: DatasetRecord, includeRaw: boolean): DatasetRecord {
    const copy = { ...record } as DatasetRecord & {
        rawData?: unknown;
        source?: unknown;
        searchStrategy?: string | null;
    };

    if (!includeRaw && 'rawData' in copy) delete copy.rawData;

    // Never expose internal collection channel (chromium_xhr, page_rehydration, …)
    if ('source' in copy) delete copy.source;

    if ('searchStrategy' in copy) {
        copy.searchStrategy = publicSearchStrategy(
            typeof copy.searchStrategy === 'string' ? copy.searchStrategy : null,
        );
    }

    return copy;
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableKeywordComments) features.push('keyword_comments');
    if (input.enableUrlComments) features.push('url_comments');
    if (input.enrichCommenters) features.push('enrich:commenters');
    return features;
}

export function validateInput(input: ActorInput): void {
    if (input.enableKeywordComments && !(input.commentKeywords?.length)) {
        throw new Error(
            'Find Videos By Keyword is on but no keywords were provided.',
        );
    }
    if (input.enableUrlComments && !(input.commentVideoUrls?.length || input.commentVideoIds?.length)) {
        throw new Error(
            'Find Videos By URL is on but no URLs or video IDs were provided.',
        );
    }
    if (!input.enableKeywordComments && !input.enableUrlComments && !input.enrichCommenters) {
        throw new Error(
            'Enable at least one comments source (keyword or URL), or turn on commenter enrichment.',
        );
    }

    if (input.webhookUrl && !/^https?:\/\//i.test(input.webhookUrl)) {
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

    const maxItems = Math.min(Math.max(input.maxItems ?? 1_000_000, 1), 1_000_000);
    const state = new TikTokRunState();
    const includeRaw = input.includeRaw === true;

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    let tokenSession: TokenSessionManager | undefined;
    if (needsSignedSession(input)) {
        const seeds =
            (input.commentKeywords?.length ?? 0) > 0
                ? input.commentKeywords ?? []
                : (input.videoKeywords?.length ?? 0) > 0
                  ? input.videoKeywords ?? []
                  : ['cooking'];
        const seedVideo =
            input.commentVideoUrls?.[0] ||
            'https://www.tiktok.com/@bankofcyprusofficial/video/7623409201200598294';

        const debugInternal = process.env.TIKTOK_DEBUG === '1';
        tokenSession = new TokenSessionManager({
            client,
            proxyConfig: readProxyEnv(),
            region,
            seedKeywords: (seeds ?? []).slice(0, 3),
            seedVideoUrl: seedVideo,
            maxBootstrapAttempts: 2,
            writeDebug: debugInternal,
            log: debugInternal ? (m) => log.info(m) : () => undefined,
        });

        log.info(LogMessages.sessionPreparing);
        const report = await tokenSession.bootstrap({ probeOtherEndpoints: false });
        if (report.ok) {
            log.info(LogMessages.sessionReady);
        } else {
            log.warning(LogMessages.sessionRetry);
        }
    }

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const finalized = finalizeRecord(record, includeRaw);

            const shouldContinue = await pushData(finalized);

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
            return state.canContinue(maxItems);
        },
        log,
        tokenSession,
    };

    if (input.enableComments && (await state.canContinue(maxItems))) {
        await runComments(input, client, ctx, state, maxItems);
    }

    if (input.enrichCommenters && (await state.canContinue(maxItems))) {
        await runEnrichCommenters(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    const commenters = await state.getCommenterCount();
    log.info(`Commenters discovered: ${commenters}`);
    log.info(LogMessages.runComplete(totalPushed));

    await tokenSession?.dispose();

    return {
        spendingLimitReached: await state.isSpendingLimitReached(),
        totalPushed,
    };
}
