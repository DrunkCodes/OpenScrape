/**
 * Search-backed discovery: keyword/phrase queries, hashtags, and @mentions.
 * All three resolve to tweets via X search and flow through the shared pipeline.
 */

import { API_PATHS } from '../config/constants.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { isFatal, pushUnavailable, streamOnItem, unavailableReasonFromError, type SourceDeps } from './shared.js';
import type { DiscoveryMode } from '../types.js';

interface SearchQuerySpec {
    /** The query string sent to X search. */
    query: string;
    /** Human-facing source reference stored on the lead + used for the cursor key. */
    ref: string;
}

async function runSearchQueries(
    specs: SearchQuerySpec[],
    discoveryMode: DiscoveryMode,
    keyPrefix: string,
    deps: SourceDeps,
): Promise<number> {
    const { input, client } = deps;
    // Latest search is reverse-chronological, so we can stop a query as soon as we hit an
    // already-seen tweet. Top search is engagement-ordered, so we scan the full cap.
    const stopOnStale = input.searchType === 'Latest';
    const control = { stopped: false };

    for (const spec of specs) {
        if (control.stopped || deps.sink.reachedLimit) break;
        const cursorKey = `${keyPrefix}:${spec.ref.toLowerCase()}`;

        try {
            await paginateStreamFromPayload<unknown>(
                (cursor) => {
                    const params: Record<string, string> = { query: spec.query, type: input.searchType };
                    if (cursor) params.cursor = cursor;
                    return client.get(API_PATHS.search, params);
                },
                { maxItems: input.perSourceScanCap, maxPages: 50 },
                streamOnItem(cursorKey, { discoveryMode, sourceQuery: spec.ref }, deps, control, stopOnStale),
            );
        } catch (error) {
            if (isFatal(error)) throw error;
            await pushUnavailable(
                deps.ctx,
                discoveryMode,
                spec.ref,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    return deps.sink.count;
}

export async function runSearchSource(deps: SourceDeps): Promise<void> {
    if (!deps.input.searchQueries.length) return;
    const specs = deps.input.searchQueries.map((q) => ({ query: q, ref: q }));
    await runSearchQueries(specs, 'search', 'search', deps);
    deps.ctx.log.info(`Search source scanned ${deps.input.searchQueries.length} query/queries.`);
}

export async function runHashtagSource(deps: SourceDeps): Promise<void> {
    if (!deps.input.hashtags.length) return;
    const specs = deps.input.hashtags.map((tag) => ({ query: `#${tag}`, ref: `#${tag}` }));
    await runSearchQueries(specs, 'hashtag', 'hashtag', deps);
    deps.ctx.log.info(`Hashtag source scanned ${deps.input.hashtags.length} hashtag(s).`);
}

export async function runMentionsSource(deps: SourceDeps): Promise<void> {
    if (!deps.input.mentionHandles.length) return;
    const specs = deps.input.mentionHandles.map((handle) => ({ query: `@${handle}`, ref: `@${handle}` }));
    await runSearchQueries(specs, 'mentions', 'mentions', deps);
    deps.ctx.log.info(`Mentions source scanned ${deps.input.mentionHandles.length} handle(s).`);
}
