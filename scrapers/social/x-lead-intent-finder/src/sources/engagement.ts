/**
 * Engagement discovery — replies to and quote-tweets of target tweets or a target
 * account's recent tweets. Great for competitor conquesting.
 */

import { API_PATHS } from '../config/constants.js';
import { stripAt, uniqueStrings } from '../utils/batching.js';
import { normalizePaginationPayload } from '../utils/pagination.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { extractTweetId } from '../normalizers/tweet.js';
import { isXUrl, parseXUrl } from '../utils/urlParser.js';
import { resolveHandlesToIds } from './timeline.js';
import {
    handleRawTweet,
    isFatal,
    pushUnavailable,
    streamOnItem,
    unavailableReasonFromError,
    type SourceDeps,
} from './shared.js';
import type { DiscoveryMode } from '../types.js';

interface TargetTweet {
    tweetId: string;
    ref: string;
}

function extractRepliesFromDetails(payload: unknown): Record<string, unknown>[] {
    if (!payload || typeof payload !== 'object') return [];
    const data = (payload as Record<string, unknown>).data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
    const chunk = (data as Record<string, unknown>).replies;
    if (Array.isArray(chunk)) {
        return chunk.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
    }
    return [];
}

/** Expand the target list (tweet ids/URLs or @accounts) into concrete tweet ids. */
async function resolveTargets(deps: SourceDeps): Promise<TargetTweet[]> {
    const targets: TargetTweet[] = [];
    const seen = new Set<string>();
    const accountHandles: string[] = [];

    for (const rawTarget of uniqueStrings(deps.input.targetTweetsOrAccounts)) {
        if (/^\d{6,25}$/.test(rawTarget)) {
            if (!seen.has(rawTarget)) {
                seen.add(rawTarget);
                targets.push({ tweetId: rawTarget, ref: rawTarget });
            }
            continue;
        }
        if (isXUrl(rawTarget)) {
            const parsed = parseXUrl(rawTarget);
            if (parsed.tweetId) {
                if (!seen.has(parsed.tweetId)) {
                    seen.add(parsed.tweetId);
                    targets.push({ tweetId: parsed.tweetId, ref: parsed.tweetId });
                }
                continue;
            }
            if (parsed.username) {
                accountHandles.push(parsed.username);
                continue;
            }
        }
        accountHandles.push(stripAt(rawTarget));
    }

    if (accountHandles.length) {
        const idMap = await resolveHandlesToIds(deps.client, accountHandles);
        for (const handle of uniqueStrings(accountHandles)) {
            const userId = idMap.get(handle.toLowerCase());
            if (!userId) {
                await pushUnavailable(deps.ctx, 'replies', `@${handle}`, 'not_found', `Account @${handle} not found.`);
                continue;
            }
            try {
                const payload = await deps.client.get(API_PATHS.userTweets, { userId });
                const page = normalizePaginationPayload(payload);
                let taken = 0;
                for (const raw of page.data) {
                    if (taken >= deps.input.targetAccountTweetLimit) break;
                    const id = raw && typeof raw === 'object' ? extractTweetId(raw as Record<string, unknown>) : null;
                    if (id && !seen.has(id)) {
                        seen.add(id);
                        targets.push({ tweetId: id, ref: `@${handle}` });
                        taken++;
                    }
                }
            } catch (error) {
                if (isFatal(error)) throw error;
                await pushUnavailable(
                    deps.ctx,
                    'replies',
                    `@${handle}`,
                    unavailableReasonFromError(error),
                    error instanceof Error ? error.message : String(error),
                );
            }
        }
    }

    return targets;
}

async function streamReplies(target: TargetTweet, deps: SourceDeps): Promise<boolean> {
    const cursorKey = `replies:${target.tweetId}`;
    let cursor: string | undefined;
    let pages = 0;
    let examined = 0;

    while (pages < 50 && examined < deps.input.perSourceScanCap && !deps.sink.reachedLimit) {
        const params: Record<string, string> = { tweetId: target.tweetId, sortBy: 'Recency' };
        if (cursor) params.cursor = cursor;
        const payload = await deps.client.get(API_PATHS.tweetDetails, params);

        const replies = pages === 0 ? extractRepliesFromDetails(payload) : normalizePaginationPayload(payload).data;
        for (const raw of replies) {
            if (examined >= deps.input.perSourceScanCap) break;
            examined++;
            const result = await handleRawTweet(
                raw,
                cursorKey,
                { discoveryMode: 'replies', leadType: 'reply', sourceQuery: target.ref },
                deps,
            );
            if (result === 'stop') return true;
            if (result === 'stale' || result === 'idle') return false;
        }

        const next = normalizePaginationPayload(payload).pagination?.nextCursor;
        cursor = next && next !== '' ? next : undefined;
        pages++;
        if (!cursor) break;
    }
    return false;
}

async function streamQuotes(target: TargetTweet, deps: SourceDeps): Promise<boolean> {
    const cursorKey = `quotes:${target.tweetId}`;
    const control = { stopped: false };
    await paginateStreamFromPayload<unknown>(
        (cursor) => {
            const params: Record<string, string> = { tweetId: target.tweetId };
            if (cursor) params.cursor = cursor;
            return deps.client.get(API_PATHS.tweetQuotes, params);
        },
        { maxItems: deps.input.perSourceScanCap, maxPages: 50 },
        streamOnItem(
            cursorKey,
            { discoveryMode: 'quotes', leadType: 'quote', sourceQuery: target.ref },
            deps,
            control,
            true,
        ),
    );
    return control.stopped;
}

export async function runEngagementSources(deps: SourceDeps): Promise<void> {
    const wantReplies = deps.input.sourceReplies;
    const wantQuotes = deps.input.sourceQuotes;
    if (!wantReplies && !wantQuotes) return;
    if (!deps.input.targetTweetsOrAccounts.length) return;

    const targets = await resolveTargets(deps);
    if (!targets.length) return;

    for (const target of targets) {
        if (deps.sink.reachedLimit) break;
        const mode: DiscoveryMode = wantReplies ? 'replies' : 'quotes';
        try {
            if (wantReplies) {
                const stop = await streamReplies(target, deps);
                if (stop) break;
            }
            if (wantQuotes && !deps.sink.reachedLimit) {
                const stop = await streamQuotes(target, deps);
                if (stop) break;
            }
        } catch (error) {
            if (isFatal(error)) throw error;
            await pushUnavailable(
                deps.ctx,
                mode,
                target.ref,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    deps.ctx.log.info(`Engagement source scanned ${targets.length} target tweet(s).`);
}
