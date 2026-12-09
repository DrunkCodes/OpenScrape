/**
 * User Profiles — batched by-usernames / by-ids with optional about-account.
 */

import { API_PATHS, BATCH } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { chunkArray, joinCsv, stripAt, uniqueStrings } from '../utils/batching.js';
import {
    fetchAboutAccount,
    fetchUsersByIds,
    pushUnavailable,
    pushUserRecord,
    unavailableReasonFromError,
} from './shared.js';
import { ApiClientError } from '../utils/retry.js';

export async function runUserProfiles(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const usernames = uniqueStrings(input.profileUsernames.map(stripAt));
    const userIds = uniqueStrings(input.profileUserIds);
    const foundUsernames = new Set<string>();
    let pushed = 0;

    for (const chunk of chunkArray(usernames, BATCH.usernames)) {
        if (pushed >= input.maxItems) break;
        try {
            let payload: unknown;
            if (chunk.length === 1) {
                payload = await client.get(API_PATHS.userByUsername, { username: chunk[0] });
                const data = (payload as { data?: unknown })?.data;
                const users = data && typeof data === 'object' ? [data as Record<string, unknown>] : [];
                for (const raw of users) {
                    const username = raw.username ? String(raw.username) : chunk[0];
                    const about = input.includeAboutAccount
                        ? await fetchAboutAccount(client, username)
                        : null;
                    await pushUserRecord(ctx, raw, {
                        featureType: 'user_profile',
                        inputRef: username,
                        includeRaw: input.includeRaw,
                        aboutAccount: about,
                    });
                    foundUsernames.add(username.toLowerCase());
                    pushed++;
                    if (pushed >= input.maxItems) break;
                }
            } else {
                payload = await client.get(API_PATHS.userByUsernames, { usernames: joinCsv(chunk) });
                const list = (payload as { data?: unknown[] })?.data ?? [];
                for (const raw of list) {
                    if (!raw || typeof raw !== 'object') continue;
                    const u = raw as Record<string, unknown>;
                    const username = u.username ? String(u.username) : chunk[0];
                    const about = input.includeAboutAccount
                        ? await fetchAboutAccount(client, username)
                        : null;
                    await pushUserRecord(ctx, u, {
                        featureType: 'user_profile',
                        inputRef: username,
                        includeRaw: input.includeRaw,
                        aboutAccount: about,
                    });
                    foundUsernames.add(username.toLowerCase());
                    pushed++;
                    if (pushed >= input.maxItems) break;
                }
            }
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                chunk.join(','),
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    if (userIds.length && pushed < input.maxItems) {
        const byId = await fetchUsersByIds(client, userIds);
        for (const id of userIds) {
            if (pushed >= input.maxItems) break;
            const raw = byId.get(id);
            if (!raw) {
                await pushUnavailable(ctx, id, 'not_found', `User id ${id} not found.`);
                continue;
            }
            const username = raw.username ? String(raw.username) : id;
            const about = input.includeAboutAccount
                ? await fetchAboutAccount(client, username)
                : null;
            await pushUserRecord(ctx, raw, {
                featureType: 'user_profile',
                inputRef: id,
                includeRaw: input.includeRaw,
                aboutAccount: about,
            });
            pushed++;
        }
    }

    for (const un of usernames) {
        if (!foundUsernames.has(un.toLowerCase())) {
            await pushUnavailable(ctx, un, 'not_found', `User @${un} not found.`);
        }
    }

    ctx.log.info(`User Profiles pushed ${pushed} record(s).`);
    return pushed;
}
