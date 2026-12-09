/**
 * DM Inbox — read conversations and messages (legacy + optional encrypted X Chat).
 */

import { API_PATHS } from '../config/constants.js';
import type { AuthClient } from '../clients/authClient.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { resolveLimit } from '../types.js';
import { uniqueStrings } from '../utils/batching.js';
import { DedupeSet } from '../utils/dedupe.js';
import { pushUnavailable, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).trim();
    return s || null;
}

interface DmInboxPayload {
    conversations?: unknown[];
    messages?: unknown[];
    inboxTimelines?: Record<string, { min_entry_id?: string; status?: string }>;
    cursor?: string | null;
    status?: string;
}

async function pushConversation(
    ctx: RunContext,
    input: NormalizedInput,
    conv: Record<string, unknown>,
    encrypted: boolean,
): Promise<void> {
    const conversationId = str(conv.id);
    if (!conversationId) return;

    const record: Record<string, unknown> = {
        featureType: 'dm_conversation',
        scrapedAt: new Date().toISOString(),
        sourceUrl: null,
        inputRef: conversationId,
        conversationId,
        type: str(conv.type),
        participants: Array.isArray(conv.participants) ? conv.participants.map(String) : [],
        lastMessageAt: str(conv.lastMessageTime) ?? str(conv.last_message_time),
        trusted: conv.trusted === true,
        encrypted,
        muted: conv.muted === true,
        readOnly: conv.readOnly === true || conv.read_only === true,
    };
    if (input.includeRaw) record.raw = conv;
    await ctx.pushData(record);
}

async function pushMessage(
    ctx: RunContext,
    input: NormalizedInput,
    msg: Record<string, unknown>,
    dedupe: DedupeSet,
    state: { pushed: number },
    encrypted = false,
): Promise<void> {
    if (state.pushed >= input.maxItems) return;
    const messageId = str(msg.id) ?? str(msg.messageId);
    if (!messageId || !dedupe.add(messageId)) return;

    const sentAt =
        str(msg.createdAt) ??
        str(msg.sentAt) ??
        (typeof msg.timestamp === 'number' ? new Date(msg.timestamp).toISOString() : null);

    const record: Record<string, unknown> = {
        featureType: 'dm_message',
        scrapedAt: new Date().toISOString(),
        sourceUrl: null,
        inputRef: str(msg.conversationId) ?? conversationIdFromMessage(msg),
        conversationId: str(msg.conversationId) ?? conversationIdFromMessage(msg),
        messageId,
        senderId: str(msg.senderId) ?? str(msg.sender_id),
        text: str(msg.text),
        sentAt,
        encrypted,
        media: msg.attachment ?? null,
    };
    if (input.includeRaw) record.raw = msg;
    await ctx.pushData(record);
    state.pushed++;
}

function conversationIdFromMessage(msg: Record<string, unknown>): string | null {
    return str(msg.conversationId) ?? str(msg.conversation_id);
}

async function ingestInboxPayload(
    ctx: RunContext,
    input: NormalizedInput,
    payload: DmInboxPayload,
    convDedupe: DedupeSet,
    msgDedupe: DedupeSet,
    state: { pushed: number },
    encrypted: boolean,
): Promise<void> {
    for (const raw of payload.conversations ?? []) {
        if (!raw || typeof raw !== 'object') continue;
        const conv = raw as Record<string, unknown>;
        const id = str(conv.id);
        if (!id || convDedupe.has(id)) continue;
        convDedupe.add(id);
        await pushConversation(ctx, input, conv, encrypted);
    }
    for (const raw of payload.messages ?? []) {
        if (!raw || typeof raw !== 'object') continue;
        await pushMessage(ctx, input, raw as Record<string, unknown>, msgDedupe, state, encrypted);
    }
}

async function paginateInboxTimeline(
    authClient: AuthClient,
    ctx: RunContext,
    input: NormalizedInput,
    path: string,
    startCursor: string,
    convDedupe: DedupeSet,
    msgDedupe: DedupeSet,
    state: { pushed: number },
): Promise<void> {
    let cursor: string | undefined = startCursor;
    let pages = 0;
    const maxPages = input.notificationsMaxPages || 100;

    while (cursor && pages < maxPages && state.pushed < input.maxItems) {
        const payload = (await authClient.get(path, { cursor })) as DmInboxPayload;
        await ingestInboxPayload(ctx, input, payload, convDedupe, msgDedupe, state, false);
        const next = payload.cursor ?? null;
        if (!next || next === cursor || payload.status === 'AT_END') break;
        cursor = next;
        pages++;
    }
}

async function fetchConversationMessages(
    authClient: AuthClient,
    ctx: RunContext,
    input: NormalizedInput,
    conversationId: string,
    msgDedupe: DedupeSet,
    state: { pushed: number },
): Promise<void> {
    const maxMessages = resolveLimit(input.dmMaxMessages, input.maxItems - state.pushed);
    let cursor: string | undefined;
    let fetched = 0;
    let pages = 0;

    while (fetched < maxMessages && state.pushed < input.maxItems && pages < 100) {
        const params: Record<string, string> = { conversationId };
        if (cursor) params.cursor = cursor;
        const payload = (await authClient.get(API_PATHS.conversation, params)) as {
            messages?: unknown[];
            conversationInfo?: Record<string, unknown>;
            hasMore?: boolean;
            cursor?: string | null;
        };

        if (pages === 0 && payload.conversationInfo) {
            await pushConversation(ctx, input, payload.conversationInfo, false);
        }

        for (const raw of payload.messages ?? []) {
            if (fetched >= maxMessages || state.pushed >= input.maxItems) break;
            if (!raw || typeof raw !== 'object') continue;
            const before = state.pushed;
            await pushMessage(ctx, input, raw as Record<string, unknown>, msgDedupe, state, false);
            if (state.pushed > before) fetched++;
        }

        if (!payload.hasMore) break;
        const next = payload.cursor ?? undefined;
        if (!next || next === cursor) break;
        cursor = next;
        pages++;
    }
}

async function fetchEncryptedHistory(
    authClient: AuthClient,
    ctx: RunContext,
    input: NormalizedInput,
    conversationId: string,
    msgDedupe: DedupeSet,
    state: { pushed: number },
): Promise<void> {
    if (!input.xchatPin || !input.xchatUserId) {
        ctx.log.warning(
            'Encrypted DM history skipped: xchatUserId and xchatPin are required for xchat/setup.',
        );
        return;
    }

    try {
        await authClient.postWithCt0(API_PATHS.xchatSetup, {
            userId: input.xchatUserId,
            pin: input.xchatPin,
        });
    } catch (error) {
        ctx.log.warning(
            `xchat/setup failed; skipping encrypted history for ${conversationId}: ${
                error instanceof Error ? error.message : String(error)
            }`,
        );
        return;
    }

    const maxMessages = resolveLimit(input.dmMaxMessages, input.maxItems - state.pushed);
    let cursor: string | undefined;
    let fetched = 0;

    while (fetched < maxMessages && state.pushed < input.maxItems) {
        const body: Record<string, unknown> = {
            conversationId: conversationId.replace('-', ':'),
            limit: Math.min(200, maxMessages - fetched),
        };
        if (cursor) body.cursor = cursor;

        const payload = (await authClient.postWithCt0(API_PATHS.xchatHistory, body)) as {
            messages?: unknown[];
            hasMore?: boolean;
            nextCursor?: string | null;
        };

        for (const raw of payload.messages ?? []) {
            if (fetched >= maxMessages || state.pushed >= input.maxItems) break;
            if (!raw || typeof raw !== 'object') continue;
            const msg = raw as Record<string, unknown>;
            msg.conversationId = conversationId;
            const before = state.pushed;
            await pushMessage(ctx, input, msg, msgDedupe, state, true);
            if (state.pushed > before) fetched++;
        }

        if (!payload.hasMore) break;
        const next = payload.nextCursor ?? undefined;
        if (!next || next === cursor) break;
        cursor = next;
    }
}

export async function runDmInbox(
    input: NormalizedInput,
    authClient: AuthClient,
    ctx: RunContext,
): Promise<number> {
    const state = { pushed: 0 };
    const convDedupe = new DedupeSet();
    const msgDedupe = new DedupeSet();
    const explicitIds = uniqueStrings(input.dmConversationIds);

    try {
        if (explicitIds.length) {
            for (const conversationId of explicitIds) {
                if (state.pushed >= input.maxItems) break;
                await fetchConversationMessages(authClient, ctx, input, conversationId, msgDedupe, state);
                if (input.dmIncludeEncrypted) {
                    await fetchEncryptedHistory(authClient, ctx, input, conversationId, msgDedupe, state);
                }
            }
        } else {
            const initial = (await authClient.get(API_PATHS.inboxInitialState)) as DmInboxPayload;
            await ingestInboxPayload(ctx, input, initial, convDedupe, msgDedupe, state, false);

            const timelines = initial.inboxTimelines ?? {};
            if (input.dmScope === 'trusted' || input.dmScope === 'both') {
                const cursor = timelines.trusted?.min_entry_id;
                if (cursor) {
                    await paginateInboxTimeline(
                        authClient,
                        ctx,
                        input,
                        API_PATHS.inboxTimelineTrusted,
                        cursor,
                        convDedupe,
                        msgDedupe,
                        state,
                    );
                }
            }
            if (input.dmScope === 'untrusted' || input.dmScope === 'both') {
                const cursor = timelines.untrusted?.min_entry_id;
                if (cursor) {
                    await paginateInboxTimeline(
                        authClient,
                        ctx,
                        input,
                        API_PATHS.inboxTimelineUntrusted,
                        cursor,
                        convDedupe,
                        msgDedupe,
                        state,
                    );
                }
            }
        }
    } catch (error) {
        if (error instanceof ApiClientError && (error.code === 'auth_expired' || error.code === 'proxy')) {
            throw error;
        }
        await pushUnavailable(
            ctx,
            'dm_inbox',
            unavailableReasonFromError(error),
            error instanceof Error ? error.message : String(error),
        );
    }

    ctx.log.info(`DM Inbox pushed ${state.pushed} record(s).`);
    return state.pushed;
}
