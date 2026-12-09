/**
 * Validate input, wire the pipeline, and run every enabled discovery source.
 */

import type { ApiClient } from './clients/apiClient.js';
import type { CursorBackend } from './cursor.js';
import { CursorStore } from './cursor.js';
import { AuthorEnricher } from './enrich.js';
import { IntentEngine } from './intent/engine.js';
import { LeadSink } from './leadSink.js';
import { normalizeInput } from './normalizeInput.js';
import {
    runCommunitySource,
    runEngagementSources,
    runHashtagSource,
    runListSource,
    runMentionsSource,
    runSearchSource,
    runTimelineSource,
    type SourceDeps,
} from './sources/index.js';
import { DedupeSet } from './utils/dedupe.js';
import { sleep } from './utils/retry.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { DEFAULTS } from './config/constants.js';
import type { ActorInput, DatasetRecord, NormalizedInput, RunContext, RunLogger, RunSummary } from './types.js';

interface SourceEntry {
    name: string;
    enabled: boolean;
    hasInput: boolean;
    missingHint: string;
    run: (deps: SourceDeps) => Promise<void>;
}

function sourceEntries(input: NormalizedInput): SourceEntry[] {
    return [
        {
            name: 'search',
            enabled: input.sourceSearch,
            hasInput: input.searchQueries.length > 0,
            missingHint: 'add "searchQueries"',
            run: runSearchSource,
        },
        {
            name: 'hashtags',
            enabled: input.sourceHashtags,
            hasInput: input.hashtags.length > 0,
            missingHint: 'add "hashtags"',
            run: runHashtagSource,
        },
        {
            name: 'mentions',
            enabled: input.sourceMentions,
            hasInput: input.mentionHandles.length > 0,
            missingHint: 'add "mentionHandles"',
            run: runMentionsSource,
        },
        {
            name: 'replies/quotes',
            enabled: input.sourceReplies || input.sourceQuotes,
            hasInput: input.targetTweetsOrAccounts.length > 0,
            missingHint: 'add "targetTweetsOrAccounts"',
            run: runEngagementSources,
        },
        {
            name: 'list',
            enabled: input.sourceList,
            hasInput: input.listIds.length > 0,
            missingHint: 'add "listIds"',
            run: runListSource,
        },
        {
            name: 'community',
            enabled: input.sourceCommunity,
            hasInput: input.communityIds.length > 0,
            missingHint: 'add "communityIds"',
            run: runCommunitySource,
        },
        {
            name: 'timeline',
            enabled: input.sourceTimeline,
            hasInput: input.timelineHandles.length > 0,
            missingHint: 'add "timelineHandles"',
            run: runTimelineSource,
        },
    ];
}

export function validateInput(input: NormalizedInput): void {
    const entries = sourceEntries(input);
    const enabled = entries.filter((e) => e.enabled);
    if (!enabled.length) {
        throw new Error('No discovery sources enabled. Turn on at least one source (e.g. sourceSearch).');
    }
    const runnable = enabled.filter((e) => e.hasInput);
    if (!runnable.length) {
        const hints = enabled.map((e) => `${e.name} (${e.missingHint})`).join('; ');
        throw new Error(`Enabled sources have no inputs. Provide inputs: ${hints}.`);
    }
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: ApiClient,
    pushData: PushDataFn,
    log: RunLogger,
    cursorBackend: CursorBackend,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    log.info(
        `topics=[${input.topicKeywords.join(', ') || 'none'}] | requireTopicMatch=${input.requireTopicMatch} | ` +
            `presets=[${input.intentPresets.join(', ')}] | matchInBio=${input.matchInBio} | minRelevance=${input.minRelevance}`,
    );
    if (input.requireTopicMatch && !input.topicKeywords.length) {
        log.warning(
            'requireTopicMatch is on but topicKeywords is empty — no leads will match. Add topicKeywords or set requireTopicMatch=false.',
        );
    }

    const engine = new IntentEngine({
        presetKeys: input.intentPresets,
        customPhrases: input.customIntentPhrases,
        matchMode: input.matchMode,
        caseSensitive: input.caseSensitive,
        onInvalidPattern: (phrase, error) => log.warning(`Ignoring invalid intent pattern "${phrase}": ${error}`),
    });
    log.info(`Intent engine ready with ${engine.patternCount} phrase pattern(s).`);

    const cursor = new CursorStore(cursorBackend, input.sinceId);
    await cursor.init();
    if (cursor.loadedSourceCount > 0) {
        log.info(`Incremental cursors loaded for ${cursor.loadedSourceCount} source(s).`);
    }

    const enricher = new AuthorEnricher(client, log.info);
    const ctx: RunContext = {
        pushData: async (record) => pushData(record),
        log,
    };
    const sink = new LeadSink({ ctx, input, enricher });
    const stats = {
        tweetsExamined: 0,
        leadsBySourceKey: new Map<string, number>(),
        consecutiveNonLeadByKey: new Map<string, number>(),
    };

    const deps: SourceDeps = {
        input,
        client,
        ctx,
        engine,
        cursor,
        sink,
        dedupe: new DedupeSet(),
        stats,
    };

    const entries = sourceEntries(input).filter((e) => e.enabled && e.hasInput);
    const sourcesScanned: string[] = [];
    const errors: string[] = [];

    try {
        for (const entry of entries) {
            if (sink.reachedLimit) break;
            sourcesScanned.push(entry.name);
            try {
                await entry.run(deps);
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) {
                    log.info('User spending limit reached — stopping remaining sources.');
                    break;
                }
                const msg = error instanceof Error ? error.message : String(error);
                errors.push(`${entry.name}: ${msg}`);
                log.error(`Source ${entry.name} failed: ${msg}`);
            }
        }
    } finally {
        try {
            await Promise.race([
                cursor.flush(),
                sleep(DEFAULTS.cursorFlushTimeoutMs).then(() => {
                    throw new Error('cursor flush timed out');
                }),
            ]);
        } catch (error) {
            log.warning(
                `Could not persist incremental cursors: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }

    const limitNote = sink.spendingLimitReached
        ? ' (spending limit reached)'
        : sink.reachedLimit
          ? ' (maxLeads cap reached)'
          : '';
    log.info(`Done. ${sink.count} lead(s) from ${stats.tweetsExamined} tweet(s) examined.${limitNote}`);

    return {
        sourcesScanned,
        tweetsExamined: stats.tweetsExamined,
        leadsEmitted: sink.count,
        upstreamRequestCount: client.upstreamRequestCount,
        errors,
        spendingLimitReached: sink.spendingLimitReached,
    };
}
