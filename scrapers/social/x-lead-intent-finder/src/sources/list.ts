/**
 * List discovery — scan tweets from one or more List timelines.
 */

import { API_PATHS } from '../config/constants.js';
import { uniqueStrings } from '../utils/batching.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { isFatal, pushUnavailable, streamOnItem, unavailableReasonFromError, type SourceDeps } from './shared.js';

export async function runListSource(deps: SourceDeps): Promise<void> {
    const listIds = uniqueStrings(deps.input.listIds);
    if (!listIds.length) return;

    const control = { stopped: false };
    for (const listId of listIds) {
        if (control.stopped || deps.sink.reachedLimit) break;
        const cursorKey = `list:${listId}`;

        try {
            await paginateStreamFromPayload<unknown>(
                (cursor) => {
                    const params: Record<string, string> = { listId };
                    if (cursor) params.cursor = cursor;
                    return deps.client.get(API_PATHS.listTweets, params);
                },
                { maxItems: deps.input.perSourceScanCap, maxPages: 50 },
                streamOnItem(cursorKey, { discoveryMode: 'list', sourceQuery: listId }, deps, control, true),
            );
        } catch (error) {
            if (isFatal(error)) throw error;
            await pushUnavailable(
                deps.ctx,
                'list',
                listId,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    deps.ctx.log.info(`List source scanned ${listIds.length} list(s).`);
}
