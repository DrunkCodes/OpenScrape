/**
 * Notifications — authenticated user's notification timeline.
 */

import { API_PATHS } from '../config/constants.js';
import type { AuthClient } from '../clients/authClient.js';
import { normalizeUser } from '../normalizers/user.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { DedupeSet } from '../utils/dedupe.js';
import { paginateStreamFromPayload } from '../utils/streamPagination.js';
import { pushUnavailable, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).trim();
    return s || null;
}

function normalizeNotification(raw: unknown, inputRef: string): Record<string, unknown> {
    if (!raw || typeof raw !== 'object') {
        return { id: null, type: null, text: null, timestamp: null, actorUser: null, targetTweetId: null };
    }
    const n = raw as Record<string, unknown>;
    const users = Array.isArray(n.users) ? n.users : [];
    const tweets = Array.isArray(n.tweets) ? n.tweets : [];
    const actorRaw = users[0];
    const tweetRaw = tweets[0];
    const actorUser = actorRaw ? normalizeUser(actorRaw) : null;
    let targetTweetId: string | null = null;
    if (tweetRaw && typeof tweetRaw === 'object') {
        targetTweetId = str((tweetRaw as Record<string, unknown>).id);
    }

    return {
        id: str(n.id),
        type: str(n.type),
        text: str(n.message) ?? str(n.text),
        timestamp: str(n.timestamp) ?? str(n.createdAt),
        url: str(n.url),
        icon: str(n.icon),
        actorUser,
        targetTweetId,
        inputRef,
    };
}

export async function runNotifications(
    input: NormalizedInput,
    authClient: AuthClient,
    ctx: RunContext,
): Promise<number> {
    const maxItems = resolveLimit(input.notificationsMax, input.maxItems);
    const dedupe = new DedupeSet();
    let pushed = 0;

    try {
        await paginateStreamFromPayload<unknown>(
            (cursor) => {
                const params: Record<string, string> = {
                    timelineType: input.notificationsType,
                    count: '20',
                };
                if (cursor) params.cursor = cursor;
                return authClient.get(API_PATHS.notifications, params);
            },
            { maxItems, maxPages: input.notificationsMaxPages },
            async (raw) => {
                if (pushed >= input.maxItems) return false;
                const norm = normalizeNotification(raw, 'notifications');
                const id = norm.id ? String(norm.id) : null;
                if (!id || !dedupe.add(id)) return;

                const record: Record<string, unknown> = {
                    featureType: 'notification',
                    scrapedAt: new Date().toISOString(),
                    sourceUrl: null,
                    inputRef: 'notifications',
                    ...norm,
                };
                if (input.includeRaw) record.raw = raw;
                await ctx.pushData(record);
                pushed++;
                if (pushed >= input.maxItems) return false;
                return;
            },
        );
    } catch (error) {
        if (error instanceof ApiClientError && (error.code === 'auth_expired' || error.code === 'proxy')) {
            throw error;
        }
        await pushUnavailable(
            ctx,
            'notifications',
            unavailableReasonFromError(error),
            error instanceof Error ? error.message : String(error),
        );
    }

    ctx.log.info(`Notifications pushed ${pushed} record(s).`);
    return pushed;
}
