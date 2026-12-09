import type { ActorInput, DatasetRecord, RunActorResult, RunContext } from './types.js';
import type { TikTokClient } from './utils/tiktokClient.js';
import { normalizeInput } from './normalizeInput.js';
import { publicSearchStrategy } from './utils/mapping.js';
import { runSearchVideos } from './features/searchVideos.js';
import { runHashtag } from './features/hashtag.js';
import { LogMessages } from './utils/actorLog.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';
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
 * Public dataset shape: strip collection-channel fields (source / rawData)
 * so buyers never see how rows were obtained.
 */
function finalizeRecord(record: DatasetRecord, includeRaw: boolean): DatasetRecord {
    const copy = { ...record } as DatasetRecord & {
        rawData?: unknown;
        source?: unknown;
        searchStrategy?: string | null;
    };

    if (!includeRaw && 'rawData' in copy) delete copy.rawData;
    if ('source' in copy) delete copy.source;

    if ('searchStrategy' in copy) {
        copy.searchStrategy = publicSearchStrategy(
            typeof copy.searchStrategy === 'string' ? copy.searchStrategy : null,
        );
    }

    return copy;
}

export function validateInput(input: ActorInput): void {
    const hasKeyword =
        input.enableVideoKeyword &&
        (input.videoKeywords?.length || input.searchKeywords?.length);
    const hasHashtag = input.enableHashtag && input.hashtags?.length;

    if (!hasKeyword && !hasHashtag) {
        throw new Error(
            'Nothing to search. Enable keyword search with videoKeywords, or hashtag search with hashtags.',
        );
    }
    if (input.enableVideoKeyword && !(input.videoKeywords?.length || input.searchKeywords?.length)) {
        throw new Error('Keyword search needs videoKeywords (e.g. ["cooking", "gym tips"]).');
    }
    if (input.enableHashtag && !input.hashtags?.length) {
        throw new Error('Hashtag search needs hashtags (e.g. ["cooking", "fyp"]).');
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

    const maxItems = Math.min(Math.max(input.maxItems ?? 1_000_000, 1), 1_000_000);
    const state = new TikTokRunState();
    const includeRaw = input.includeRaw === true;

    // In-flight webhook deliveries — fired non-blocking so parallel workers keep
    // moving, then drained before the run ends so no record is dropped at exit.
    const pendingWebhooks = new Set<Promise<void>>();

    const enabled: string[] = [];
    if (input.enableVideoKeyword) enabled.push('videos:keyword');
    if (input.enableHashtag) enabled.push('videos:hashtag');
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    let tokenSession: TokenSessionManager | undefined;
    if (needsSignedSession(input)) {
        const seeds = input.videoKeywords?.length
            ? input.videoKeywords
            : input.hashtags?.length
              ? input.hashtags
              : ['cooking'];

        log.info(LogMessages.sessionPreparing);
        tokenSession = new TokenSessionManager({
            client,
            proxyConfig: readProxyEnv(),
            region,
            seedKeywords: seeds.slice(0, 3),
            maxBootstrapAttempts: 2,
            writeDebug: process.env.TIKTOK_DEBUG === '1',
            log: process.env.TIKTOK_DEBUG === '1' ? (m) => log.info(m) : () => undefined,
        });
        const report = await tokenSession.bootstrap();
        if (report.ok) log.info(LogMessages.sessionReady);
        else log.warning(LogMessages.sessionRetry);
    }

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const finalized = finalizeRecord(record, includeRaw);
            const shouldContinue = await pushData(finalized);

            if (shouldContinue && input.webhookUrl) {
                // Fire-and-forget so parallel workers are not blocked on webhook latency.
                const delivery = sendWebhook(
                    finalized,
                    input.webhookUrl,
                    input.webhookFormat ?? 'json',
                    log.warning,
                ).finally(() => pendingWebhooks.delete(delivery));
                pendingWebhooks.add(delivery);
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

    if (input.enableVideoKeyword && (await state.canContinue(maxItems))) {
        await runSearchVideos(input, client, ctx, state, maxItems);
    }
    if (
        input.enableHashtag &&
        (await state.canContinue(maxItems))
    ) {
        await runHashtag(input, client, ctx, state, maxItems);
    }

    // Drain any in-flight webhook deliveries so none are cut off at run exit.
    if (pendingWebhooks.size) {
        await Promise.allSettled([...pendingWebhooks]);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    await tokenSession?.dispose();

    return {
        spendingLimitReached: await state.isSpendingLimitReached(),
        totalPushed,
    };
}
