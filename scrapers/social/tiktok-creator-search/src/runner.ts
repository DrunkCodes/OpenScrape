import type { ActorInput, DatasetRecord, RunActorResult, RunContext } from './types.js';
import type { TikTokClient } from './utils/tiktokClient.js';
import { normalizeInput } from './normalizeInput.js';
import { runUserProfile } from './features/userProfile.js';
import { LogMessages } from './utils/actorLog.js';
import { DETAIL_CONCURRENCY, ENRICH_CONCURRENCY } from './utils/concurrency.js';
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
    if ('source' in copy) delete copy.source;

    return copy;
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableAccounts) {
        const mode = input.accountMode ?? 'url';
        if (mode === 'keyword') features.push('creators:discover');
        else features.push('creators:profiles');
        if (input.accountFetchRecentVideos) features.push('creators:recent_videos');
    }
    return features;
}

export function validateInput(input: ActorInput): void {
    if (!input.enableAccounts) {
        throw new Error(
            'No feature enabled. Turn on "Search or discover creators" (by username/URL or by keyword).',
        );
    }

    if (input.accountMode === 'keyword') {
        if (!input.accountKeywords?.length) {
            throw new Error('Discover creators (keyword mode) needs accountKeywords.');
        }
    } else if (
        !(
            input.accountUsernames?.length ||
            input.usernames?.length ||
            input.accountUrls?.length
        )
    ) {
        throw new Error(
            'Creator profiles needs accountUsernames or accountUrls.',
        );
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

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.parallelMode(Math.max(DETAIL_CONCURRENCY, ENRICH_CONCURRENCY)));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    // Creator discovery (keyword) or recent-video grids need the live session.
    let tokenSession: TokenSessionManager | undefined;
    if (needsSignedSession(input)) {
        const seeds = input.accountKeywords?.length
            ? input.accountKeywords
            : input.accountUsernames?.length
              ? input.accountUsernames
              : ['tiktok'];
        const seedVideo =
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

    if (input.enableAccounts && (await state.canContinue(maxItems))) {
        // Creator profiles (URL or keyword discovery). When accountFetchRecentVideos
        // is on, each profile row embeds its recent videos inline — no
        // separate video rows are produced.
        await runUserProfile(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    await tokenSession?.dispose();

    return {
        spendingLimitReached: await state.isSpendingLimitReached(),
        totalPushed,
    };
}
