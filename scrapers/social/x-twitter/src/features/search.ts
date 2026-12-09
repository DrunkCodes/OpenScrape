/**
 * Search — GET /tw-v2/search with cursor pagination and post-fetch filters.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import { normalizeTweet } from '../normalizers/tweet.js';
import { normalizeUser } from '../normalizers/user.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import {
    passesSearchFilters,
    pushUnavailable,
    pushUserRecord,
    unavailableReasonFromError,
} from './shared.js';
import { ApiClientError } from '../utils/retry.js';

export async function runSearch(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const queries =
        input.searchQueries.length > 0 ? input.searchQueries : input.searchTerms;
    if (!queries.length) return 0;

    const maxPerQuery = resolveLimit(input.searchMaxResultsPerQuery, input.maxItems);
    const isPeopleSearch = input.searchType === 'People';
    const dedupe = new DedupeSet();
    let pushed = 0;

    for (const query of queries) {
        if (pushed >= input.maxItems) break;

        const remaining = input.maxItems - pushed;
        const queryCap = Math.min(maxPerQuery, remaining);

        try {
            await paginateStreamFromPayload<unknown>(
                (cursor) => {
                    const params: Record<string, string> = {
                        query,
                        type: input.searchType,
                    };
                    if (cursor) params.cursor = cursor;
                    return client.get(API_PATHS.search, params);
                },
                { maxItems: queryCap, maxPages: input.searchMaxPages },
                async (raw) => {
                    if (isPeopleSearch) {
                        const user = normalizeUser(raw);
                        if (!user.id || !dedupe.add(user.id)) return;
                        await pushUserRecord(ctx, raw, {
                            featureType: 'user_profile',
                            inputRef: query,
                            includeRaw: input.includeRaw,
                        });
                        pushed++;
                        if (pushed >= input.maxItems) return false;
                        return;
                    }

                    const tweet = normalizeTweet(raw, {
                        featureType: 'search',
                        inputRef: query,
                        query,
                        includeRaw: input.includeRaw,
                    });
                    if (!tweet.id) return;
                    if (!passesSearchFilters(tweet, input)) return;
                    if (!dedupe.add(tweet.id)) return;
                    await ctx.pushData(tweet);
                    pushed++;
                    if (pushed >= input.maxItems) return false;
                    return;
                },
            );
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                query,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`Search pushed ${pushed} record(s) across ${queries.length} query/queries.`);
    return pushed;
}
