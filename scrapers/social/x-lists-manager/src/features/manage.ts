/**
 * MANAGE mode — create lists, add/remove members, and (optionally) update or
 * delete lists on the user's own account. Every attempted operation emits one
 * flat `list_action` row via `runAction`, which enforces the write-safety
 * model (maxActions cap, pacing, stop-on-session/proxy-error).
 */

import { API_PATHS } from '../config/constants.js';
import type { WriteClient } from '../clients/writeClient.js';
import { extractNewListId } from '../clients/writeClient.js';
import type { ListMemberItem, NormalizedInput, RunContext } from '../types.js';
import { stripAt } from '../utils/batching.js';
import { ApiClientError } from '../utils/retry.js';
import { BudgetExceededError } from '../utils/budget.js';
import { listSourceUrl } from '../utils/urlParser.js';
import { resolveUserIds, runAction, textPreview, type RunState } from './shared.js';

async function createLists(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    for (const item of input.createLists) {
        const name = (item.name ?? '').trim();
        const isPrivate = item.isPrivate ?? true;
        const validationError = !name ? 'Skipped — create list requires a name.' : null;

        await runAction(
            ctx,
            state,
            {
                operation: 'create',
                inputRef: name || '(no name)',
                listId: null,
                plannedRequest: {
                    endpoint: 'list/create',
                    name,
                    description: item.description ? textPreview(item.description) : '',
                    isPrivate,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { name, isPrivate };
                if (item.description) body.description = item.description;
                const raw = await client.postOnce(API_PATHS.listCreate, body);
                const newId = extractNewListId(raw);
                if (!newId) {
                    // A 2xx with no new list id is not provable success.
                    throw new ApiClientError(
                        'The list was accepted but no new list id was returned; not treated as success.',
                        200,
                        'invalid',
                    );
                }
                return { listId: newId, resultId: newId, resultUrl: listSourceUrl(newId), raw };
            },
        );
    }
}

async function memberOps(
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
    items: ListMemberItem[],
    operation: 'add_member' | 'remove_member',
    path: string,
    endpointLabel: string,
): Promise<void> {
    if (!items.length) return;

    // Resolve every @handle across the batch up front.
    const usernames = items.map((i) => i.username).filter((u): u is string => Boolean(u));
    const ids = items.map((i) => i.userId).filter((u): u is string => Boolean(u));
    const resolved = await resolveUserIds(client, ids, usernames);

    for (const item of items) {
        const listId = item.listId?.trim() ?? '';
        const token = item.userId?.trim() || (item.username ? stripAt(item.username) : '');
        const isNumeric = /^\d{1,25}$/.test(token);
        const userId = isNumeric ? token : resolved.get(token.toLowerCase()) ?? null;

        const validationError = !listId
            ? 'Skipped — list member action requires a listId.'
            : !token
              ? 'Skipped — list member action requires a userId or username.'
              : !userId
                ? `Skipped — could not resolve "${token}" to a user id.`
                : null;

        await runAction(
            ctx,
            state,
            {
                operation,
                inputRef: `${listId}:${token}`,
                listId: listId || null,
                plannedRequest: {
                    endpoint: endpointLabel,
                    listId,
                    userId: userId ?? `(unresolved: ${token})`,
                },
                validationError,
            },
            async () => {
                const raw = await client.post(path, { listId, userId });
                return { resultId: userId, raw };
            },
        );
    }
}

async function updateLists(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    for (const item of input.updateLists) {
        const listId = (item.listId ?? '').trim();
        const hasChange =
            item.name !== undefined || item.description !== undefined || item.isPrivate !== undefined;
        const validationError = !listId
            ? 'Skipped — update list requires a listId.'
            : !hasChange
              ? 'Skipped — update list requires at least one field to change (name, description, or isPrivate).'
              : null;

        await runAction(
            ctx,
            state,
            {
                operation: 'update',
                inputRef: listId || '(no listId)',
                listId: listId || null,
                plannedRequest: {
                    endpoint: 'list/update',
                    listId,
                    ...(item.name !== undefined ? { name: item.name } : {}),
                    ...(item.description !== undefined ? { description: textPreview(item.description) } : {}),
                    ...(item.isPrivate !== undefined ? { isPrivate: item.isPrivate } : {}),
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { listId };
                if (item.name !== undefined) body.name = item.name;
                if (item.description !== undefined) body.description = item.description;
                if (item.isPrivate !== undefined) body.isPrivate = item.isPrivate;
                const raw = await client.postOnce(API_PATHS.listUpdate, body);
                return { resultId: listId, raw };
            },
        );
    }
}

async function deleteLists(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    for (const listId of input.deleteListIds) {
        await runAction(
            ctx,
            state,
            {
                operation: 'delete',
                inputRef: listId,
                listId,
                plannedRequest: { endpoint: 'list/delete', listId },
            },
            async () => {
                const raw = await client.postOnce(API_PATHS.listDelete, { listId });
                return { resultId: listId, raw };
            },
        );
    }
}

export async function runManage(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    try {
        await createLists(input, client, ctx, state);
        await memberOps(
            client,
            ctx,
            state,
            input.addListMembers,
            'add_member',
            API_PATHS.listAddMember,
            'list/add-member',
        );
        await memberOps(
            client,
            ctx,
            state,
            input.removeListMembers,
            'remove_member',
            API_PATHS.listRemoveMember,
            'list/remove-member',
        );
        await updateLists(input, client, ctx, state);
        await deleteLists(input, client, ctx, state);
    } catch (error) {
        // A budget stop raised outside runAction (e.g. during @handle
        // resolution) ends manage cleanly; the run summary flags stopped-early.
        if (error instanceof BudgetExceededError) {
            state.stopped = true;
            ctx.log.warning(
                `Reached the upstream request budget (${error.limit}); stopping remaining manage actions.`,
            );
            return;
        }
        throw error;
    }
}
