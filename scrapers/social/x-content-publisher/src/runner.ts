/**
 * Validate input and dispatch enabled action groups sequentially.
 */

import { createWriteClient } from './clients/writeClient.js';
import { normalizeInput } from './normalizeInput.js';
import { runCommunities, runEngagement, runLists, runPosts, runProfile } from './features/index.js';
import { newRunState } from './features/shared.js';
import type {
    ActionResult,
    ActionStatus,
    ActorInput,
    NormalizedInput,
    RunContext,
    RunLogger,
    RunSummary,
} from './types.js';
import { isValidProxy } from './utils/proxy.js';
import { isSpendingLimitError } from './utils/actionResult.js';

export function getEnabledGroups(input: NormalizedInput): string[] {
    const groups: string[] = [];
    if (input.enablePosts) groups.push('posts');
    if (input.enableEngagement) groups.push('engagement');
    if (input.enableProfile) groups.push('profile');
    if (input.enableLists) groups.push('lists');
    if (input.enableCommunities) groups.push('communities');
    return groups;
}

/** Count concrete actions the run will attempt (before the maxActions cap). */
export function countPlanned(input: NormalizedInput): number {
    let n = 0;
    if (input.enablePosts) {
        n += input.createPosts.length + input.replies.length + input.quotes.length + input.deleteTweetIds.length;
    }
    if (input.enableEngagement) {
        n +=
            input.likeTweetIds.length +
            input.unlikeTweetIds.length +
            input.retweetTweetIds.length +
            input.unretweetTweetIds.length +
            input.bookmarkTweetIds.length +
            input.unbookmarkTweetIds.length +
            input.followUserIds.length +
            input.followUsernames.length +
            input.unfollowUserIds.length +
            input.unfollowUsernames.length;
    }
    if (input.enableProfile) {
        const hasFields =
            input.profileName || input.profileBio || input.profileLocation || input.profileWebsite;
        n += (hasFields ? 1 : 0) + (input.avatarUrl ? 1 : 0) + (input.bannerUrl ? 1 : 0);
    }
    if (input.enableLists) {
        n += input.createLists.length + input.addListMembers.length + input.removeListMembers.length;
    }
    if (input.enableCommunities) {
        n +=
            input.communityPosts.length +
            input.communityReplies.length +
            input.communityQuotes.length +
            input.joinCommunityIds.length +
            input.leaveCommunityIds.length;
    }
    return n;
}

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledGroups(input);
    if (!enabled.length) {
        throw new Error('No action groups enabled. Enable at least one group (Posts, Engagement, Profile, Lists, or Communities).');
    }

    if (countPlanned(input) === 0) {
        throw new Error('No actions to perform. Add at least one target (post text, tweet id, username, list, or community) to an enabled group.');
    }

    // Proxy format is validated whenever supplied.
    if (input.userProxy && !isValidProxy(input.userProxy)) {
        throw new Error('The proxy details look incomplete. Please fill in Proxy host, Proxy port, Proxy username, and Proxy password (or provide a full host:port@user:pass string in the advanced field).');
    }

    // Every action writes to the user's account, so a session + sticky proxy
    // are always required.
    if (!input.authToken) {
        throw new Error('Missing X auth token. Paste your account auth_token (see the field tip or the README for how to get it).');
    }
    if (!input.userProxy) {
        throw new Error('Missing proxy. Fill in Proxy host, Proxy port, Proxy username, and Proxy password. A rotating/Apify proxy is not used, for account safety.');
    }
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: ActionResult) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledGroups(input);
    log.info(`Enabled groups: ${enabled.join(', ')}`);

    const statusCounts: Record<ActionStatus, number> = { success: 0, failed: 0, skipped: 0 };
    const actionTypeCounts: Record<string, number> = {};
    const errors: string[] = [];

    const countingPush = async (record: ActionResult): Promise<boolean | void> => {
        statusCounts[record.status] = (statusCounts[record.status] ?? 0) + 1;
        actionTypeCounts[record.actionType] = (actionTypeCounts[record.actionType] ?? 0) + 1;
        if (record.status === 'failed' && record.message) {
            errors.push(`${record.actionType}: ${record.message}`);
        }
        return pushData(record);
    };

    const client = createWriteClient({
        authToken: input.authToken,
        userProxy: input.userProxy,
        retry: {
            maxRetries: input.maxRetries,
            baseDelayMs: input.retryBaseDelayMs,
            maxDelayMs: input.retryMaxDelayMs,
        },
    });

    const ctx: RunContext = { pushData: countingPush, log, input };
    const state = newRunState();

    const runGroup = async (key: string, fn: () => Promise<void>): Promise<void> => {
        if (state.spendingLimitReached) return;
        try {
            await fn();
        } catch (error) {
            if (isSpendingLimitError(error)) {
                state.spendingLimitReached = true;
                state.stopped = true;
                log.info('User spending limit reached — stopping remaining groups.');
                return;
            }
            const msg = error instanceof Error ? error.message : String(error);
            errors.push(`${key}: ${msg}`);
            log.error(`Group ${key} failed: ${msg}`);
        }
    };

    if (input.enablePosts) await runGroup('posts', () => runPosts(input, client, ctx, state));
    if (input.enableEngagement) await runGroup('engagement', () => runEngagement(input, client, ctx, state));
    if (input.enableProfile) await runGroup('profile', () => runProfile(input, client, ctx, state));
    if (input.enableLists) await runGroup('lists', () => runLists(input, client, ctx, state));
    if (input.enableCommunities) await runGroup('communities', () => runCommunities(input, client, ctx, state));

    return {
        enabledGroups: enabled,
        plannedActions: state.planned,
        statusCounts,
        actionTypeCounts,
        upstreamRequestCount: client.upstreamRequestCount,
        stoppedEarly: state.stopped,
        errors,
        spendingLimitReached: state.spendingLimitReached,
    };
}
