import type { ActorInput, DatasetRecord, RunContext, RunSummary } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { CursorStore, type CursorBackend } from './cursor.js';
import { AuthorEnricher } from './enrich.js';
import { IntentEngine } from './intent/engine.js';
import { LeadSink } from './leadSink.js';
import { runLeadScan } from './features/leadScan.js';
import { runLeadSearch, type LeadFeatureDeps } from './features/leadSearch.js';
import type { RedditClient } from './utils/redditClient.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

export function validateInput(input: ReturnType<typeof normalizeInput>): void {
    const wantsSearch = input.mode === 'search' || input.mode === 'both';
    const wantsScan = input.mode === 'scan' || input.mode === 'both';

    if (wantsSearch && !wantsScan && !input.searchQueries.length) {
        throw new Error('Search mode is selected but "searchQueries" is empty. Add queries or switch mode to "scan".');
    }
    if (wantsScan && !wantsSearch && !input.subreddits.length) {
        throw new Error('Scan mode is selected but "subreddits" is empty. Add subreddits or switch mode to "search".');
    }
    if (input.mode === 'both' && !input.searchQueries.length && !input.subreddits.length) {
        throw new Error('No sources provided. Add "searchQueries" (search) and/or "subreddits" (scan).');
    }
    if (input.requireTopicMatch && !input.topicKeywords.length) {
        // Not fatal, but leads without topic gating are much noisier — warn via thrown-free path.
    }
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: RedditClient,
    pushData: PushDataFn,
    log: RunContext['log'],
    cursorBackend: CursorBackend,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    log.info(
        `Mode=${input.mode} | stream=${input.stream} | presets=[${input.intentPresets.join(', ')}] | ` +
            `topics=[${input.topicKeywords.join(', ') || 'none'}] | requireTopicMatch=${input.requireTopicMatch}`,
    );
    if (input.requireTopicMatch && !input.topicKeywords.length) {
        log.warning('requireTopicMatch is true but topicKeywords is empty — no leads will match. Add topics or set requireTopicMatch=false.');
    }

    const engine = new IntentEngine({
        presetKeys: input.intentPresets,
        customPhrases: input.customIntentPhrases,
        matchMode: input.matchMode,
        caseSensitive: input.caseSensitive,
        onInvalidPattern: (phrase) => log.warning(`Skipping invalid intent pattern: "${phrase}"`),
    });
    log.info(`Intent engine ready with ${engine.patternCount} phrase pattern(s).`);

    const cursor = new CursorStore(cursorBackend, input.sinceId);
    await cursor.init();

    const enricher = new AuthorEnricher(client, log.info);
    const ctx: RunContext = {
        pushData: async (record) => pushData(record),
        log,
    };
    const sink = new LeadSink({ ctx, input, enricher });
    const deps: LeadFeatureDeps = { engine, cursor, sink };

    try {
        if (input.mode === 'search' || input.mode === 'both') {
            await runLeadSearch(input, client, ctx, deps);
        }
        if (!sink.reachedLimit && (input.mode === 'scan' || input.mode === 'both')) {
            await runLeadScan(input, client, ctx, deps);
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            log.info('User spending limit reached — lead finder finished gracefully.');
        } else {
            throw error;
        }
    } finally {
        try {
            await cursor.flush();
        } catch {
            log.warning('Could not persist incremental cursors.');
        }
    }

    const limitNote = sink.spendingLimitReached
        ? ' (spending limit reached)'
        : sink.reachedLimit
          ? ' (maxLeads cap reached)'
          : '';
    log.info(`Done. ${sink.count} lead(s) streamed to the dataset.${limitNote}`);

    return {
        leadsEmitted: sink.count,
        spendingLimitReached: sink.spendingLimitReached,
    };
}
