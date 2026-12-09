/**
 * LISTS: create list, add member, remove member.
 */

import { WRITE_PATHS } from '../config/constants.js';
import type { WriteClient } from '../clients/writeClient.js';
import type { ListMemberItem, NormalizedInput, RunContext } from '../types.js';
import { stripAt } from '../utils/batching.js';
import { resolveUserIds, runAction, textPreview, type RunState } from './shared.js';

async function memberOps(
    ctx: RunContext,
    state: RunState,
    client: WriteClient,
    items: ListMemberItem[],
    actionType: 'add_list_member' | 'remove_list_member',
    path: string,
    endpointLabel: string,
): Promise<void> {
    if (!items.length) return;

    const usernames = items.map((i) => i.username).filter((u): u is string => Boolean(u));
    const ids = items.map((i) => i.userId).filter((u): u is string => Boolean(u));
    const resolved = await resolveUserIds(client, ids, usernames);

    for (const item of items) {
        const listId = item.listId?.trim() ?? '';
        const token = item.userId?.trim() || (item.username ? stripAt(item.username) : '');
        const isNumeric = /^\d{1,25}$/.test(token);
        const userId = isNumeric ? token : resolved.get(token) ?? null;

        const validationError = !listId
            ? 'Skipped — list member action requires a listId.'
            : !token
              ? 'Skipped — list member action requires a userId or username.'
              : !userId
                ? `Skipped — could not resolve @${token} to a user id.`
                : null;

        await runAction(
            ctx,
            state,
            {
                actionType,
                inputRef: `${listId}:${token}`,
                targetId: listId,
                plannedRequest: { endpoint: endpointLabel, listId, userId: userId ?? `(unresolved @${token})` },
                validationError,
            },
            async () => {
                const raw = await client.post(path, { listId, userId });
                return { targetId: listId, raw };
            },
        );
    }
}

export async function runLists(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    // --- Create lists ---
    for (const item of input.createLists) {
        const name = (item.name ?? '').trim();
        const validationError = !name ? 'Skipped — create list requires a name.' : null;

        await runAction(
            ctx,
            state,
            {
                actionType: 'create_list',
                inputRef: name || '(no name)',
                plannedRequest: {
                    endpoint: 'list/create',
                    name,
                    description: item.description ? textPreview(item.description, 80) : '',
                    isPrivate: item.isPrivate ?? true,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { name };
                if (item.description) body.description = item.description;
                body.isPrivate = item.isPrivate ?? true;
                const raw = await client.post(WRITE_PATHS.listCreate, body);
                return { raw };
            },
        );
    }

    await memberOps(ctx, state, client, input.addListMembers, 'add_list_member', WRITE_PATHS.listAddMember, 'list/add-member');
    await memberOps(
        ctx,
        state,
        client,
        input.removeListMembers,
        'remove_list_member',
        WRITE_PATHS.listRemoveMember,
        'list/remove-member',
    );
}
