/**
 * Shared feature helpers:
 *  - `pushUnavailable` for targets that cannot be read/managed (never crashes),
 *  - `resolveUserIds` for @handle -> numeric id resolution (batched),
 *  - the central `runAction` executor for MANAGE writes (validation / run-stop /
 *    budget / pacing / fatal-stop), which pushes exactly one `list_action` row.
 */

import { API_PATHS, BATCH, redactUpstream } from '../config/constants.js';
import type { WriteClient } from '../clients/writeClient.js';
import { extractResult } from '../clients/writeClient.js';
import type {
    ActionResult,
    ActionStatus,
    ManageOperation,
    RunContext,
    UnavailableReason,
} from '../types.js';
import { listSourceUrl } from '../utils/urlParser.js';
import { chunkArray, joinCsv, stripAt, uniqueStrings } from '../utils/batching.js';
import { ApiClientError, sleep } from '../utils/retry.js';
import { BudgetExceededError } from '../utils/budget.js';

// --- Unavailable rows -------------------------------------------------------

export async function pushUnavailable(
    ctx: RunContext,
    listId: string | null,
    inputRef: string,
    reason: UnavailableReason,
    message: string | null,
): Promise<void> {
    await ctx.pushData({
        featureType: 'unavailable',
        scrapedAt: new Date().toISOString(),
        sourceUrl: listSourceUrl(listId),
        inputRef,
        listId,
        status: 'unavailable',
        reason,
        message: redactUpstream(message),
    });
}

export function unavailableReasonFromError(error: unknown): UnavailableReason {
    if (error instanceof ApiClientError) {
        if (error.code === 'auth_expired' || error.code === 'auth') return 'auth_expired';
        if (error.code === 'proxy') return 'proxy';
        if (error.code === 'not_found') return 'not_found';
        if (error.code === 'private') return 'private';
        if (error.code === 'rate_limited') return 'rate_limited';
    }
    return 'invalid';
}

// --- Username -> id resolution ----------------------------------------------

/**
 * Resolve a mix of numeric ids and @usernames to numeric ids. Returns a map
 * keyed by the ORIGINAL input token (id or lowercased username) → numeric id.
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
                    API_PATHS.userByUsername,
                    { username: chunk[0] },
                );
                const id = payload?.data?.id ? String(payload.data.id) : null;
                if (id) map.set(chunk[0].toLowerCase(), id);
            } else {
                const payload = await client.get<{ data?: Array<{ id?: unknown; username?: unknown }> }>(
                    API_PATHS.userByUsernames,
                    { usernames: joinCsv(chunk) },
                );
                const list = Array.isArray(payload?.data) ? payload.data : [];
                for (const u of list) {
                    const id = u?.id ? String(u.id) : null;
                    const un = u?.username ? String(u.username).toLowerCase() : null;
                    if (id && un) map.set(un, id);
                }
            }
        } catch (error) {
            // A budget stop must halt the whole run, not be mistaken for an
            // unresolved handle — let it propagate to runManage.
            if (error instanceof BudgetExceededError) throw error;
            // Otherwise unresolved usernames stay absent; the caller emits a
            // skipped row.
        }
    }
    return map;
}

// --- MANAGE action executor -------------------------------------------------

/** Mutable run-wide counters shared across the manage feature. */
export interface RunState {
    /** Actions attempted, capped by maxActions. */
    planned: number;
    /** Writes actually dispatched (success / failed / ambiguous). */
    performed: number;
    /** True once a session/proxy error aborts the remainder of the run. */
    stopped: boolean;
}

export function newRunState(): RunState {
    return { planned: 0, performed: 0, stopped: false };
}

export interface ActionSpec {
    operation: ManageOperation;
    inputRef: string | null;
    listId: string | null;
    /** Secret-free description of the request, recorded on the result row. */
    plannedRequest: Record<string, unknown>;
    /** Non-null = validation failed; the action is skipped with this message. */
    validationError?: string | null;
}

export interface PerformResult {
    /** Overrides the row's listId (e.g. the new list id from a create). */
    listId?: string | null;
    resultId?: string | null;
    resultUrl?: string | null;
    apiAction?: string | null;
    raw?: unknown;
}

function baseRow(
    ctx: RunContext,
    spec: ActionSpec,
    status: ActionStatus,
    extra: Partial<ActionResult>,
): ActionResult {
    const listId = extra.listId ?? spec.listId;
    return {
        featureType: 'list_action',
        scrapedAt: new Date().toISOString(),
        sourceUrl: listSourceUrl(listId),
        inputRef: spec.inputRef,
        listId,
        operation: spec.operation,
        status,
        apiAction: extra.apiAction ?? null,
        resultId: extra.resultId ?? null,
        resultUrl: extra.resultUrl ?? null,
        plannedRequest: spec.plannedRequest,
        message: extra.message ?? null,
        ...(ctx.input.includeRaw && 'raw' in extra ? { raw: extra.raw } : {}),
    };
}

/**
 * Execute one MANAGE action end-to-end with every safety rail:
 * validation-skip → run-stopped-skip → budget-skip → perform → pace.
 */
export async function runAction(
    ctx: RunContext,
    state: RunState,
    spec: ActionSpec,
    perform: () => Promise<PerformResult>,
): Promise<void> {
    if (spec.validationError) {
        await ctx.pushData(baseRow(ctx, spec, 'skipped', { message: spec.validationError }));
        return;
    }

    if (state.stopped) {
        await ctx.pushData(
            baseRow(ctx, spec, 'skipped', {
                message: 'Skipped — run stopped after a session/proxy error.',
            }),
        );
        return;
    }

    if (state.planned >= ctx.input.maxActions) {
        await ctx.pushData(
            baseRow(ctx, spec, 'skipped', {
                message: `Skipped — maxActions limit (${ctx.input.maxActions}) reached.`,
            }),
        );
        return;
    }

    state.planned++;

    let budgetSkipped = false;
    try {
        const result = await perform();
        const extracted = extractResult(result.raw);
        const effectiveListId = result.listId ?? spec.listId;
        await ctx.pushData(
            baseRow(ctx, spec, 'success', {
                listId: effectiveListId,
                apiAction: result.apiAction ?? extracted.apiAction,
                resultId: result.resultId ?? extracted.resultId,
                resultUrl: result.resultUrl ?? listSourceUrl(effectiveListId),
                raw: result.raw,
            }),
        );
    } catch (error) {
        if (error instanceof BudgetExceededError) {
            // The budget throws before the write is dispatched, so this action
            // never happened — record it as skipped and stop the run.
            budgetSkipped = true;
            state.stopped = true;
            await ctx.pushData(
                baseRow(ctx, spec, 'skipped', {
                    message: `Skipped — upstream request budget (maxUpstreamRequests=${error.limit}) reached before this action was sent.`,
                }),
            );
            ctx.log.warning(
                `Reached the upstream request budget (${error.limit}); stopping remaining actions.`,
            );
        } else {
            const isAmbiguous = error instanceof ApiClientError && error.code === 'ambiguous';
            const message =
                error instanceof Error ? redactUpstream(error.message) : redactUpstream(String(error));
            await ctx.pushData(baseRow(ctx, spec, isAmbiguous ? 'ambiguous' : 'failed', { message }));

            if (isRunFatal(error) && ctx.input.stopOnAuthOrProxyError) {
                state.stopped = true;
                ctx.log.error('Session or proxy error — stopping remaining actions for this run.');
            }
        }
    } finally {
        if (!budgetSkipped) {
            state.performed++;
            if (ctx.input.delayBetweenActionsMs > 0) {
                await sleep(ctx.input.delayBetweenActionsMs);
            }
        }
    }
}

/**
 * Session (401/403) and proxy (407) errors are run-fatal for the remaining
 * auth-dependent actions: hammering a dead token/proxy wastes budget and can
 * worsen an account lock.
 */
export function isRunFatal(error: unknown): boolean {
    return error instanceof ApiClientError && (error.code === 'auth_expired' || error.code === 'proxy');
}

export function textPreview(text: string | undefined | null, len = 80): string {
    const t = (text ?? '').replace(/\s+/g, ' ').trim();
    return t.length > len ? `${t.slice(0, len)}…` : t;
}
