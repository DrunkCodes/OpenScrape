/**
 * Validate input, run the followers/following export, aggregate a run summary.
 */

import type { ApiClient } from './clients/apiClient.js';
import { runNetwork } from './features/network.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, NormalizedInput, RunContext, RunLogger, RunSummary } from './types.js';
import { applyFreeTier } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

export function validateInput(input: NormalizedInput): void {
    if (!input.usernames.length && !input.userIds.length) {
        throw new Error(
            'No accounts provided. Add at least one X username (without @) or user ID.',
        );
    }
    if (!input.relationships.length) {
        throw new Error(
            'No relationships selected. Choose at least one of: followers, following, verified_followers, subscriptions.',
        );
    }
    if (input.maxItems < 1) {
        throw new Error('maxItems must be at least 1.');
    }
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: ApiClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users.
    const paywall = applyFreeTier(input.maxItems, input.maxUsersPerAccount);
    input.maxItems = paywall.effectiveMaxItems;
    input.maxUsersPerAccount = paywall.effectiveMaxUsersPerAccount;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                    `free accounts are not allowed to run it. ` +
                    `Upgrade your Apify plan to access the data.`,
            );
        } else if (paywall.limited) {
            log.info(
                `Free tier active — results capped at ${paywall.freeTierMaxItems} per run and ` +
                    `${paywall.freeTierMaxUsersPerAccount} per account${tier}. ` +
                    `Upgrade to a paid Apify plan for unlimited exports.`,
            );
        } else {
            log.info(`Paying user — no free-tier caps applied${tier}.`);
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): exit with an empty summary.
    if (paywall.blocked) {
        const emptyCounts = {
            followers: 0,
            following: 0,
            verified_followers: 0,
            subscriptions: 0,
        } as Record<string, number>;
        return {
            relationships: input.relationships,
            accountsRequested: input.usernames.length + input.userIds.length,
            accountsResolved: 0,
            recordCounts: emptyCounts,
            unavailableCount: 0,
            upstreamRequestCount: 0,
            errors: [],
            spendingLimitReached: false,
            paywall: {
                detected: paywall.detected,
                isPaying: paywall.isPaying,
                pricingTier: paywall.pricingTier,
                limited: paywall.limited,
                blocked: paywall.blocked,
                freeTierMaxItems: paywall.freeTierMaxItems,
                freeTierMaxUsersPerAccount: paywall.freeTierMaxUsersPerAccount,
            },
        };
    }

    const accountsRequested = input.usernames.length + input.userIds.length;
    log.info(
        `Exporting [${input.relationships.join(', ')}] for ${accountsRequested} account(s); ` +
            `maxUsersPerAccount=${input.maxUsersPerAccount || 'unlimited'}, maxItems=${input.maxItems}.`,
    );

    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            const canContinue = await pushData(record);
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(
                    'User spending limit reached — stopping further collection to avoid unpaid work.',
                );
            }
            return canContinue;
        },
        log,
    };
    const errors: string[] = [];

    let result = {
        recordCounts: {
            followers: 0,
            following: 0,
            verified_followers: 0,
            subscriptions: 0,
        } as Record<string, number>,
        unavailableCount: 0,
        accountsResolved: 0,
        spendingLimitReached: false,
    };
    try {
        result = await runNetwork(input, client, ctx);
        if (result.spendingLimitReached) spendingLimitReached = true;
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — export finished gracefully.');
        } else {
            const msg = error instanceof Error ? error.message : String(error);
            errors.push(msg);
            log.error(`Run failed: ${msg}`);
        }
    }

    return {
        relationships: input.relationships,
        accountsRequested,
        accountsResolved: result.accountsResolved,
        recordCounts: result.recordCounts,
        unavailableCount: result.unavailableCount,
        upstreamRequestCount: client.upstreamRequestCount,
        errors,
        spendingLimitReached,
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            limited: paywall.limited,
            blocked: paywall.blocked,
            freeTierMaxItems: paywall.freeTierMaxItems,
            freeTierMaxUsersPerAccount: paywall.freeTierMaxUsersPerAccount,
        },
    };
}
