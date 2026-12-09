/**
 * Build and push a single flat `ActionResult` row per attempted action.
 */

import { redactUpstream } from '../config/constants.js';
import type { ActionResult, ActionType, RunContext } from '../types.js';
import { ApiClientError } from './retry.js';
import { SpendingLimitReachedError } from './spendingLimit.js';

export interface ResultFields {
    actionType: ActionType;
    apiAction?: string | null;
    inputRef?: string | null;
    targetId?: string | null;
    resultId?: string | null;
    resultUrl?: string | null;
    plannedRequest?: Record<string, unknown> | null;
    message?: string | null;
    raw?: unknown;
}

function baseRow(fields: ResultFields, status: ActionResult['status']): ActionResult {
    return {
        actionType: fields.actionType,
        status,
        apiAction: fields.apiAction ?? null,
        inputRef: fields.inputRef ?? null,
        targetId: fields.targetId ?? null,
        resultId: fields.resultId ?? null,
        resultUrl: fields.resultUrl ?? null,
        plannedRequest: fields.plannedRequest ?? null,
        message: fields.message ?? null,
        timestamp: new Date().toISOString(),
    };
}

/** Returns false when PPE budget is exhausted after a successful write. */
export async function pushSuccess(ctx: RunContext, fields: ResultFields): Promise<boolean> {
    const row = baseRow(fields, 'success');
    if (ctx.input.includeRaw && fields.raw !== undefined) row.raw = fields.raw;
    const keepGoing = await ctx.pushData(row);
    return keepGoing !== false;
}

/** Returns false when PPE budget is exhausted after a successful write. */
export async function pushSkipped(ctx: RunContext, fields: ResultFields): Promise<boolean> {
    const keepGoing = await ctx.pushData(baseRow(fields, 'skipped'));
    return keepGoing !== false;
}

/** Returns false when PPE budget is exhausted after a successful write. */
export async function pushFailed(ctx: RunContext, fields: ResultFields, error: unknown): Promise<boolean> {
    const row = baseRow({ ...fields, message: fields.message ?? errorMessage(error) }, 'failed');
    if (ctx.input.includeRaw && fields.raw !== undefined) row.raw = fields.raw;
    const keepGoing = await ctx.pushData(row);
    return keepGoing !== false;
}

/** Redacted, provider-agnostic message for a failed action. */
export function errorMessage(error: unknown): string {
    if (error instanceof ApiClientError) return redactUpstream(error.message);
    if (error instanceof Error) return redactUpstream(error.message);
    return redactUpstream(String(error));
}

/**
 * Session/proxy errors are fatal for the remaining auth-dependent actions:
 * hammering a dead token/proxy wastes budget and can worsen an account lock.
 */
export function isRunFatal(error: unknown): boolean {
    return error instanceof ApiClientError && (error.code === 'auth_expired' || error.code === 'proxy');
}

export function isSpendingLimitError(error: unknown): boolean {
    return error instanceof SpendingLimitReachedError;
}
