/**
 * Core monitor: for each watched query, page through newest-first ("Latest")
 * search results.
 *
 * Run modes:
 *  - latest      — fetch up to maxNewPerQuery most recent tweets; ignore saved
 *                  state (one-shot snapshot for ad-hoc runs).
 *  - incremental — only tweets newer than the last run; stop paginating when
 *                  reaching the saved watermark (for scheduled monitoring).
 */

import { API_PATHS, DEFAULTS, SEARCH_TYPE_LATEST } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import type {
    CanonicalTweet,
    MonitorState,
    NormalizedInput,
    QueryRunResult,
    RunContext,
} from '../types.js';
import { resolveLimit, resolveGlobalMaxItems } from '../types.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { isNewerThan, toSnowflake } from '../utils/snowflake.js';
import { ApiClientError } from '../utils/retry.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';
import type { WebhookClient } from '../webhook/webhookClient.js';
import { getQueryState, setQueryState } from '../state/monitorState.js';
import { passesSearchFilters, pushUnavailable, unavailableReasonFromError } from './shared.js';

export interface MonitorOutcome {
    totalNew: number;
    queryResults: QueryRunResult[];
}

export async function runMonitor(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
    state: MonitorState,
    webhook: WebhookClient | null,
): Promise<MonitorOutcome> {
    const queryResults: QueryRunResult[] = [];
    let totalNew = 0;
    let spendingStop = false;
    const incremental = input.runMode === 'incremental';
    const globalMax = resolveGlobalMaxItems(input.maxItems, DEFAULTS.maxItemsCeiling);

    for (const query of input.queries) {
        if (spendingStop || totalNew >= globalMax) break;

        const previous = incremental ? getQueryState(state, query) : null;
        const previousMaxId = incremental ? toSnowflake(previous?.maxId ?? null) : null;
        const firstRun = incremental && previousMaxId === null;

        const remaining = globalMax - totalNew;
        const queryCap = resolveLimit(input.maxNewPerQuery, remaining);

        const dedupe = new DedupeSet();
        let newCount = 0;
        let newMax: bigint | null = incremental ? previousMaxId : null;
        let newestCreatedAt: string | null = previous?.newestCreatedAt ?? null;

        let buffer: CanonicalTweet[] = [];
        let chunkIndex = 0;
        let webhookDelivered = 0;
        let webhookFailed = 0;
        const flushWebhook = async (): Promise<void> => {
            if (!webhook || buffer.length === 0) return;
            const chunk = buffer;
            buffer = [];
            const ok = await webhook.postChunk(query, chunk, chunkIndex++);
            if (ok) webhookDelivered += chunk.length;
            else webhookFailed += chunk.length;
        };

        try {
            await paginateStreamFromPayload<unknown>(
                (cursor) => {
                    const params: Record<string, string> = {
                        query,
                        type: SEARCH_TYPE_LATEST,
                    };
                    if (cursor) params.cursor = cursor;
                    return client.get(API_PATHS.search, params);
                },
                { maxItems: remaining, maxPages: DEFAULTS.maxPagesPerQuery },
                async (raw) => {
                    const tweet = normalizeTweet(raw, {
                        featureType: 'monitor',
                        inputRef: query,
                        query,
                        includeRaw: input.includeRaw,
                    });
                    const id = tweet.id;
                    if (!id) return;

                    // Incremental: stop when we reach a tweet from a previous run.
                    if (
                        incremental &&
                        previousMaxId !== null &&
                        !isNewerThan(id, previousMaxId)
                    ) {
                        return false;
                    }

                    if (incremental) {
                        const bid = toSnowflake(id);
                        if (bid !== null && (newMax === null || bid > newMax)) {
                            newMax = bid;
                            newestCreatedAt = tweet.createdAt ?? newestCreatedAt;
                        }
                    }

                    if (!passesSearchFilters(tweet, input)) return;
                    if (!dedupe.add(id)) return;

                    try {
                        const keepGoing = await ctx.pushData(tweet);
                        newCount++;
                        totalNew++;

                        if (webhook) {
                            buffer.push(tweet);
                            if (buffer.length >= input.webhookBatchSize) {
                                await flushWebhook();
                            }
                        }

                        if (keepGoing === false) {
                            spendingStop = true;
                            return false;
                        }
                    } catch (error) {
                        if (error instanceof SpendingLimitReachedError) {
                            spendingStop = true;
                            return false;
                        }
                        throw error;
                    }

                    if (newCount >= queryCap) return false;
                    if (totalNew >= globalMax) return false;
                    return;
                },
            );

            await flushWebhook();
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                spendingStop = true;
                await flushWebhook();
            } else if (error instanceof ApiClientError && error.code === 'auth') {
                throw error;
            } else {
                await flushWebhook();
                try {
                    await pushUnavailable(
                        ctx,
                        query,
                        unavailableReasonFromError(error),
                        error instanceof Error ? error.message : String(error),
                    );
                } catch (pushErr) {
                    if (pushErr instanceof SpendingLimitReachedError) {
                        spendingStop = true;
                    } else {
                        throw pushErr;
                    }
                }
            }
        }

        if (incremental) {
            setQueryState(state, query, {
                maxId: newMax !== null ? newMax.toString() : (previous?.maxId ?? null),
                newestCreatedAt,
                updatedAt: new Date().toISOString(),
                lastNewCount: newCount,
            });
        }

        queryResults.push({
            query,
            firstRun: incremental ? firstRun : false,
            newCount,
            previousMaxId: incremental ? (previous?.maxId ?? null) : null,
            newMaxId:
                incremental && newMax !== null
                    ? newMax.toString()
                    : incremental
                      ? (previous?.maxId ?? null)
                      : null,
            newestCreatedAt: incremental ? newestCreatedAt : null,
            webhookDelivered,
            webhookFailed,
        });

        const label = incremental ? 'new' : 'latest';
        ctx.log.info(
            `Query ${JSON.stringify(query)}: ${newCount} ${label} tweet(s)` +
                (firstRun ? ' (first incremental run — baseline set).' : '.'),
        );
    }

    return { totalNew, queryResults };
}
