/**
 * Community discovery — scan tweets from one or more Communities.
 */

import { API_PATHS } from '../config/constants.js';
import { uniqueStrings } from '../utils/batching.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { isFatal, pushUnavailable, streamOnItem, unavailableReasonFromError, type SourceDeps } from './shared.js';

export async function runCommunitySource(deps: SourceDeps): Promise<void> {
    const communityIds = uniqueStrings(deps.input.communityIds);
    if (!communityIds.length) return;

    const control = { stopped: false };
    for (const communityId of communityIds) {
        if (control.stopped || deps.sink.reachedLimit) break;
        const cursorKey = `community:${communityId}`;

        try {
            await paginateStreamFromPayload<unknown>(
                (cursor) => {
                    const params: Record<string, string> = { communityId, sortBy: 'Recency' };
                    if (cursor) params.cursor = cursor;
                    return deps.client.get(API_PATHS.communityTweets, params);
                },
                { maxItems: deps.input.perSourceScanCap, maxPages: 50 },
                streamOnItem(cursorKey, { discoveryMode: 'community', sourceQuery: communityId }, deps, control, true),
            );
        } catch (error) {
            if (isFatal(error)) throw error;
            await pushUnavailable(
                deps.ctx,
                'community',
                communityId,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    deps.ctx.log.info(`Community source scanned ${communityIds.length} communit(ies).`);
}
