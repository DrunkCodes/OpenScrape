/**
 * Shared plumbing for every discovery source: a single tweet-processing pipeline
 * (normalize → cursor → dedupe → pre-filter → evaluate → sink) and unavailable rows.
 */

import { DEFAULTS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import type { CursorStore } from '../cursor.js';
import type { IntentEngine } from '../intent/engine.js';
import type { LeadSink } from '../leadSink.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import { evaluateTweetLead, passesPreFilters, type EvalContext } from '../lead.js';
import { ApiClientError } from '../utils/retry.js';
import type { DedupeSet } from '../utils/dedupe.js';
import type { DiscoveryMode, NormalizedInput, RunContext, UnavailableReason } from '../types.js';

export interface SourceScanStats {
    tweetsExamined: number;
    leadsBySourceKey: Map<string, number>;
    consecutiveNonLeadByKey: Map<string, number>;
}

export interface SourceDeps {
    input: NormalizedInput;
    client: ApiClient;
    ctx: RunContext;
    engine: IntentEngine;
    cursor: CursorStore;
    sink: LeadSink;
    dedupe: DedupeSet;
    stats: SourceScanStats;
}

export type StepResult = 'continue' | 'stop' | 'stale' | 'idle';

function bumpIdleCounter(deps: SourceDeps, cursorKey: string): StepResult {
    const n = (deps.stats.consecutiveNonLeadByKey.get(cursorKey) ?? 0) + 1;
    deps.stats.consecutiveNonLeadByKey.set(cursorKey, n);
    if (n >= DEFAULTS.idleStopAfterNonLeadTweets) {
        deps.ctx.log.info(
            `Stopping ${cursorKey}: ${n} consecutive new tweet(s) with no matching leads (idle stop).`,
        );
        return 'idle';
    }
    return 'continue';
}

/**
 * Run one raw tweet through the full pipeline.
 * - 'stop'  → maxLeads reached.
 * - 'stale' → tweet is at/below the incremental floor (already seen on a previous run).
 * - 'idle'  → no matching leads in a long run of new tweets (post-lead or incremental scan).
 * - 'continue' → keep paging.
 */
export async function handleRawTweet(
    raw: unknown,
    cursorKey: string,
    evalCtx: EvalContext,
    deps: SourceDeps,
): Promise<StepResult> {
    const tweet = normalizeTweet(raw, { includeRaw: deps.input.includeRaw });
    if (!tweet.id) return 'continue';

    deps.stats.tweetsExamined++;
    deps.cursor.observe(cursorKey, tweet.id);

    // Check incremental floor before dedupe so stale tweets always stop pagination.
    if (!deps.cursor.isNew(cursorKey, tweet.id)) {
        return 'stale';
    }

    if (!deps.dedupe.add(tweet.id)) return 'continue';

    const leadsFromSource = deps.stats.leadsBySourceKey.get(cursorKey) ?? 0;
    const trackIdle = deps.cursor.hasFloor(cursorKey) || leadsFromSource > 0;

    if (!passesPreFilters(tweet, deps.input)) {
        return trackIdle ? bumpIdleCounter(deps, cursorKey) : 'continue';
    }

    const lead = evaluateTweetLead(tweet, evalCtx, { input: deps.input, engine: deps.engine });
    if (!lead) {
        return trackIdle ? bumpIdleCounter(deps, cursorKey) : 'continue';
    }

    deps.stats.leadsBySourceKey.set(cursorKey, leadsFromSource + 1);
    deps.stats.consecutiveNonLeadByKey.set(cursorKey, 0);

    const cont = await deps.sink.accept(lead, tweet.author);
    return cont ? 'continue' : 'stop';
}

export interface PageControl {
    /** Set true when maxLeads is reached — stops the whole run. */
    stopped: boolean;
}

/**
 * Build a paginateStream `onItem` callback that funnels tweets through the pipeline and
 * short-circuits pagination on maxLeads, incremental cursor, or idle (no-lead) stop.
 */
export function streamOnItem(
    cursorKey: string,
    evalCtx: EvalContext,
    deps: SourceDeps,
    control: PageControl,
    stopOnStale: boolean,
): (raw: unknown) => Promise<boolean | void> {
    return async (raw: unknown) => {
        const result = await handleRawTweet(raw, cursorKey, evalCtx, deps);
        if (result === 'stop') {
            control.stopped = true;
            return false;
        }
        if (result === 'stale' && stopOnStale) {
            deps.ctx.log.info(`Stopping ${cursorKey}: reached incremental cursor (no newer tweets).`);
            return false;
        }
        if (result === 'idle') {
            return false;
        }
        return;
    };
}

export function unavailableReasonFromError(error: unknown): UnavailableReason {
    if (error instanceof ApiClientError) {
        if (error.code === 'auth_expired' || error.code === 'auth') return 'auth_expired';
        if (error.code === 'not_found') return 'not_found';
        if (error.code === 'private') return 'private';
        if (error.code === 'rate_limited') return 'rate_limited';
    }
    return 'invalid';
}

export async function pushUnavailable(
    ctx: RunContext,
    discoveryMode: DiscoveryMode | null,
    target: string,
    reason: UnavailableReason,
    message: string | null,
): Promise<void> {
    // SpendingLimitReachedError (if any) propagates so the runner stops the run.
    await ctx.pushData({
        featureType: 'unavailable',
        discoveryMode,
        target,
        reason,
        message,
        scrapedAt: new Date().toISOString(),
    });
}

/** Auth errors abort the whole run; everything else becomes an unavailable row. */
export function isFatal(error: unknown): boolean {
    return error instanceof ApiClientError && error.code === 'auth';
}
