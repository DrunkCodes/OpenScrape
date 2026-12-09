/**
 * Timeline discovery — scan recent tweets from specific accounts.
 */

import { API_PATHS, BATCH } from '../config/constants.js';
import { chunkArray, joinCsv, uniqueStrings } from '../utils/batching.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import type { ApiClient } from '../clients/apiClient.js';
import { isFatal, pushUnavailable, streamOnItem, unavailableReasonFromError, type SourceDeps } from './shared.js';

function extractUsers(payload: unknown): Record<string, unknown>[] {
    if (!payload || typeof payload !== 'object') return [];
    const data = (payload as Record<string, unknown>).data;
    if (Array.isArray(data)) return data.filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'));
    if (data && typeof data === 'object') return [data as Record<string, unknown>];
    return [];
}

/** Resolve @handles → numeric user ids (batched). */
export async function resolveHandlesToIds(client: ApiClient, handles: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (const chunk of chunkArray(uniqueStrings(handles), BATCH.usernames)) {
        try {
            const payload =
                chunk.length === 1
                    ? await client.get(API_PATHS.userByUsername, { username: chunk[0] })
                    : await client.get(API_PATHS.userByUsernames, { usernames: joinCsv(chunk) });
            for (const user of extractUsers(payload)) {
                const id = user.id ? String(user.id) : null;
                const username = user.username ? String(user.username).toLowerCase() : null;
                if (id && username) map.set(username, id);
            }
        } catch {
            // caller reports unresolved handles as unavailable
        }
    }
    return map;
}

export async function runTimelineSource(deps: SourceDeps): Promise<void> {
    const handles = uniqueStrings(deps.input.timelineHandles);
    if (!handles.length) return;

    const idMap = await resolveHandlesToIds(deps.client, handles);
    const control = { stopped: false };

    for (const handle of handles) {
        if (control.stopped || deps.sink.reachedLimit) break;
        const userId = idMap.get(handle.toLowerCase());
        if (!userId) {
            await pushUnavailable(deps.ctx, 'timeline', `@${handle}`, 'not_found', `Account @${handle} not found.`);
            continue;
        }
        const cursorKey = `timeline:${handle.toLowerCase()}`;

        try {
            await paginateStreamFromPayload<unknown>(
                (cursor) => {
                    const params: Record<string, string> = { userId };
                    if (cursor) params.cursor = cursor;
                    return deps.client.get(API_PATHS.userTweets, params);
                },
                { maxItems: deps.input.perSourceScanCap, maxPages: 50 },
                streamOnItem(cursorKey, { discoveryMode: 'timeline', sourceQuery: `@${handle}` }, deps, control, true),
            );
        } catch (error) {
            if (isFatal(error)) throw error;
            await pushUnavailable(
                deps.ctx,
                'timeline',
                `@${handle}`,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    deps.ctx.log.info(`Timeline source scanned ${handles.length} account(s).`);
}
