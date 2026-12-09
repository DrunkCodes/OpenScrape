/**
 * Shared feature helpers: the central per-action executor (budget / pacing /
 * run-fatal handling), username -> id resolution, and media building.
 */

import { BATCH, MEDIA_MAX_ITEMS, WRITE_PATHS } from '../config/constants.js';
import { extractResult, type WriteClient } from '../clients/writeClient.js';
import type { ActionType, MediaInput, MediaPayload, RunContext } from '../types.js';
import { chunkArray, joinCsv, stripAt, uniqueStrings } from '../utils/batching.js';
import { isRunFatal, isSpendingLimitError, pushFailed, pushSkipped, pushSuccess } from '../utils/actionResult.js';
import { sleep } from '../utils/retry.js';

/** Mutable run-wide counters shared across feature modules. */
export interface RunState {
    /** Actions attempted, capped by maxActions. */
    planned: number;
    /** Writes actually performed (success or failed). */
    performed: number;
    /** True once a session/proxy error aborts the remainder of the run. */
    stopped: boolean;
    /** True when PPE spend limit stopped the run (no more rows charged). */
    spendingLimitReached: boolean;
}

export function newRunState(): RunState {
    return { planned: 0, performed: 0, stopped: false, spendingLimitReached: false };
}

function markSpendingStop(ctx: RunContext, state: RunState): void {
    if (state.spendingLimitReached) return;
    state.spendingLimitReached = true;
    state.stopped = true;
    ctx.log.info('User spending limit reached — stopping remaining actions.');
}

export interface ActionSpec {
    actionType: ActionType;
    inputRef: string | null;
    targetId?: string | null;
    /** Secret-free description of the request, recorded on the result row. */
    plannedRequest: Record<string, unknown>;
    /** Non-null = validation failed; the action is skipped with this message. */
    validationError?: string | null;
}

export interface PerformResult {
    targetId?: string | null;
    resultId?: string | null;
    resultUrl?: string | null;
    raw?: unknown;
}

/**
 * Execute one action end-to-end with all safety rails:
 * validation-skip → run-stopped-skip → budget-skip → perform.
 */
export async function runAction(
    ctx: RunContext,
    state: RunState,
    spec: ActionSpec,
    perform: () => Promise<PerformResult>,
): Promise<void> {
    // PPE budget exhausted: do not emit more rows (would charge / waste work).
    if (state.spendingLimitReached) return;

    if (spec.validationError) {
        try {
            const keepGoing = await pushSkipped(ctx, {
                actionType: spec.actionType,
                inputRef: spec.inputRef,
                plannedRequest: spec.plannedRequest,
                message: spec.validationError,
            });
            if (!keepGoing) markSpendingStop(ctx, state);
        } catch (error) {
            if (isSpendingLimitError(error)) markSpendingStop(ctx, state);
            else throw error;
        }
        return;
    }

    if (state.stopped) {
        // Auth/proxy stop still records skip rows; spending stop does not (above).
        try {
            const keepGoing = await pushSkipped(ctx, {
                actionType: spec.actionType,
                inputRef: spec.inputRef,
                plannedRequest: spec.plannedRequest,
                message: 'Skipped — run stopped after a session/proxy error.',
            });
            if (!keepGoing) markSpendingStop(ctx, state);
        } catch (error) {
            if (isSpendingLimitError(error)) markSpendingStop(ctx, state);
            else throw error;
        }
        return;
    }

    if (state.planned >= ctx.input.maxActions) {
        try {
            const keepGoing = await pushSkipped(ctx, {
                actionType: spec.actionType,
                inputRef: spec.inputRef,
                plannedRequest: spec.plannedRequest,
                message: `Skipped — maxActions limit (${ctx.input.maxActions}) reached.`,
            });
            if (!keepGoing) markSpendingStop(ctx, state);
        } catch (error) {
            if (isSpendingLimitError(error)) markSpendingStop(ctx, state);
            else throw error;
        }
        return;
    }

    state.planned++;

    try {
        const result = await perform();
        const extracted = extractResult(result.raw);
        const keepGoing = await pushSuccess(ctx, {
            actionType: spec.actionType,
            apiAction: extracted.apiAction,
            inputRef: spec.inputRef,
            targetId: result.targetId ?? spec.targetId ?? null,
            resultId: result.resultId ?? extracted.resultId,
            resultUrl: result.resultUrl ?? extracted.resultUrl,
            plannedRequest: spec.plannedRequest,
            raw: result.raw,
        });
        if (!keepGoing) markSpendingStop(ctx, state);
    } catch (error) {
        if (isSpendingLimitError(error)) {
            markSpendingStop(ctx, state);
            return;
        }
        try {
            const keepGoing = await pushFailed(
                ctx,
                {
                    actionType: spec.actionType,
                    inputRef: spec.inputRef,
                    targetId: spec.targetId ?? null,
                    plannedRequest: spec.plannedRequest,
                },
                error,
            );
            if (!keepGoing) markSpendingStop(ctx, state);
        } catch (pushErr) {
            if (isSpendingLimitError(pushErr)) markSpendingStop(ctx, state);
            else throw pushErr;
        }
        if (isRunFatal(error) && ctx.input.stopOnAuthOrProxyError) {
            state.stopped = true;
            ctx.log.error('Session or proxy error — stopping remaining actions for this run.');
        }
    } finally {
        state.performed++;
        if (ctx.input.delayBetweenActionsMs > 0 && !state.spendingLimitReached) {
            await sleep(ctx.input.delayBetweenActionsMs);
        }
    }
}

/** Build the upstream `media` array from URL strings and/or base64 objects. */
export function buildMedia(item: { mediaUrls?: string[]; media?: MediaInput[] }): MediaPayload[] {
    const out: MediaPayload[] = [];
    for (const raw of item.mediaUrls ?? []) {
        const url = (raw ?? '').trim();
        if (url) out.push({ url });
    }
    for (const m of item.media ?? []) {
        if (m?.url && m.url.trim()) out.push({ url: m.url.trim() });
        else if (m?.data && m?.type) out.push({ data: m.data, type: m.type });
        else if (m?.media_id && m.media_id.trim()) out.push({ media_id: m.media_id.trim() });
    }
    return out.slice(0, MEDIA_MAX_ITEMS);
}

/** Summarize media without exposing base64 payloads in result rows. */
export function mediaSummary(media: MediaPayload[]): string[] {
    return media.map((m) =>
        'url' in m ? m.url : 'media_id' in m ? `media_id(${m.media_id})` : `base64(${m.type})`,
    );
}

/**
 * Resolve a mix of numeric ids and @usernames to numeric ids.
 * Returns a map keyed by the ORIGINAL input token (id or username) → id.
 */
export async function resolveUserIds(
    client: WriteClient,
    ids: string[],
    usernames: string[],
): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (const id of uniqueStrings(ids)) map.set(id, id);

    const names = uniqueStrings(usernames.map(stripAt));
    for (const chunk of chunkArray(names, BATCH.usernames)) {
        try {
            if (chunk.length === 1) {
                const payload = await client.get<{ data?: { id?: unknown; username?: unknown } }>(
                    WRITE_PATHS.userByUsername,
                    { username: chunk[0] },
                );
                const id = payload?.data?.id ? String(payload.data.id) : null;
                if (id) map.set(chunk[0], id);
            } else {
                const payload = await client.get<{ data?: Array<{ id?: unknown; username?: unknown }> }>(
                    WRITE_PATHS.userByUsernames,
                    { usernames: joinCsv(chunk) },
                );
                const list = Array.isArray(payload?.data) ? payload.data : [];
                for (const u of list) {
                    const id = u?.id ? String(u.id) : null;
                    const un = u?.username ? String(u.username) : null;
                    if (id && un) {
                        // Map back to whichever input token the caller used.
                        const original = names.find((n) => n.toLowerCase() === un.toLowerCase());
                        map.set(original ?? un, id);
                    }
                }
            }
        } catch {
            // Unresolved usernames stay absent; the caller emits a skipped row.
        }
    }
    return map;
}

export function textPreview(text: string | undefined | null, len = 60): string {
    const t = (text ?? '').replace(/\s+/g, ' ').trim();
    return t.length > len ? `${t.slice(0, len)}…` : t;
}
