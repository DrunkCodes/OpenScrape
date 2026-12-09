/**
 * Validate input, dispatch the active operating modes (READ and/or MANAGE),
 * and assemble the per-run summary.
 */

import { createReadClient } from './clients/readClient.js';
import { createWriteClient } from './clients/writeClient.js';
import { runManage, runRead } from './features/index.js';
import { newRunState } from './features/shared.js';
import { normalizeInput } from './normalizeInput.js';
import type {
    ActorInput,
    DatasetRecord,
    NormalizedInput,
    RunContext,
    RunLogger,
    RunSummary,
} from './types.js';
import { isValidProxy } from './utils/proxy.js';
import type { PaywallStatus } from './utils/paywall.js';
import { FreeTierLimitReachedError } from './utils/paywall.js';
import { RequestBudget } from './utils/budget.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

/** Number of MANAGE operations queued (before the maxActions cap). */
export function countManageOperations(input: NormalizedInput): number {
    return (
        input.createLists.length +
        input.addListMembers.length +
        input.removeListMembers.length +
        input.updateLists.length +
        input.deleteListIds.length
    );
}

export function getModes(input: NormalizedInput): string[] {
    const modes: string[] = [];
    if (input.listIds.length) modes.push('read');
    if (input.enableManage && countManageOperations(input) > 0) modes.push('manage');
    return modes;
}

export function validateInput(input: NormalizedInput): void {
    const readActive = input.listIds.length > 0;
    const manageRequested = input.enableManage;
    const manageOps = countManageOperations(input);

    if (!readActive && !manageRequested) {
        throw new Error(
            'Nothing to do. Provide one or more lists in "List targets" to read them, or tick "Enable Manage mode" and add a create/add/remove operation.',
        );
    }

    if (manageRequested) {
        if (manageOps === 0) {
            throw new Error(
                'Manage mode is enabled but no operations were provided. Add a list to create, members to add/remove, or a list to update/delete.',
            );
        }
        if (!input.authToken) {
            throw new Error(
                'Manage mode requires your X auth token. Fill the "X auth token" field with your account\'s auth_token cookie (see the field tip or README).',
            );
        }
        if (!input.userProxy) {
            throw new Error(
                'Manage mode requires a sticky proxy. Fill the Proxy host/port/username/password fields (or the advanced full proxy string). A rotating/Apify proxy must not be used for logged-in actions.',
            );
        }
        if (!isValidProxy(input.userProxy)) {
            throw new Error(
                'Your proxy details are incomplete or malformed. Provide host, port, username, and password (they assemble to host:port@user:pass, e.g. proxy.example.com:8080@myuser:mypass).',
            );
        }
    }
}

export async function runActor(
    rawInput: ActorInput,
    /**
     * Push one dataset row and charge the PPE event when applicable.
     * Return false when the user's spend limit is reached so collection stops
     * (Apify does not stop the Actor for you after the budget is exhausted).
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event#handling-the-charge-limit
     */
    pushData: (record: DatasetRecord) => Promise<boolean | void>,
    log: RunLogger,
    /** Free-plan gate decision (from resolvePaywall()). Omitted → no gating. */
    paywall?: PaywallStatus,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Paid-only policy: block free users immediately, before any scraping or
    // charging. The run finishes gracefully with a clear upgrade message.
    if (paywall?.blocked) {
        log.warning(
            'Paid only: free-plan accounts cannot access this data. ' +
                'Upgrade to a paid Apify plan to use it.',
        );
        return {
            mode: getModes(input),
            listCount: input.listIds.length,
            recordCounts: {},
            operationCounts: {},
            statusCounts: {},
            recordsPushed: 0,
            paywall,
            upstreamRequestCount: 0,
            stoppedEarly: true,
            errors: [],
        };
    }

    const modes = getModes(input);
    log.info(`Operating mode(s): ${modes.join(', ') || '(none)'}`);

    const recordCounts: Record<string, number> = {};
    const operationCounts: Record<string, number> = {};
    const statusCounts: Record<string, number> = {};
    const errors: string[] = [];
    let recordsPushed = 0;
    let spendingLimitReached = false;
    let freeTierCapped = false;
    let warnedFreeTierUserCap = false;
    const freeTierUserRowsByList = new Map<string, number>();

    // In 'limit' mode a free user gets a small sample; caps are owner-tunable
    // via FREE_TIER_MAX_ITEMS / FREE_TIER_MAX_USERS_PER_ACCOUNT.
    const withinFreeTierCaps = (record: DatasetRecord): boolean => {
        if (!paywall?.limited) return true;

        if (recordsPushed >= paywall.maxItems) {
            freeTierCapped = true;
            throw new FreeTierLimitReachedError();
        }

        const r = record as Record<string, unknown>;
        const featureType = typeof r.featureType === 'string' ? r.featureType : '';
        if (featureType === 'list_members' || featureType === 'list_followers') {
            const listId = typeof r.listId === 'string' && r.listId ? r.listId : '_';
            const count = freeTierUserRowsByList.get(listId) ?? 0;
            if (count >= paywall.maxUsersPerAccount) {
                if (!warnedFreeTierUserCap) {
                    warnedFreeTierUserCap = true;
                    log.warning(
                        `Free tier is limited to ${paywall.maxUsersPerAccount} user row(s) per list ` +
                            '(FREE_TIER_MAX_USERS_PER_ACCOUNT) — upgrade to a paid Apify plan for full data.',
                    );
                }
                return false;
            }
            freeTierUserRowsByList.set(listId, count + 1);
        }
        return true;
    };

    const countingPush = async (record: DatasetRecord): Promise<void> => {
        if (spendingLimitReached) {
            throw new SpendingLimitReachedError();
        }

        if (!withinFreeTierCaps(record)) return;

        const canContinue = await pushData(record);
        if (canContinue === false) {
            spendingLimitReached = true;
            throw new SpendingLimitReachedError();
        }

        recordsPushed++;
        const r = record as Record<string, unknown>;
        const featureType = typeof r.featureType === 'string' ? r.featureType : 'unknown';
        recordCounts[featureType] = (recordCounts[featureType] ?? 0) + 1;

        if (featureType === 'list_action') {
            const operation = typeof r.operation === 'string' ? r.operation : 'unknown';
            const status = typeof r.status === 'string' ? r.status : 'unknown';
            operationCounts[operation] = (operationCounts[operation] ?? 0) + 1;
            statusCounts[status] = (statusCounts[status] ?? 0) + 1;
            if ((status === 'failed' || status === 'ambiguous') && typeof r.message === 'string') {
                errors.push(`${operation}: ${r.message}`);
            }
        } else if (featureType === 'unavailable') {
            statusCounts.unavailable = (statusCounts.unavailable ?? 0) + 1;
        }
    };

    const ctx: RunContext = { pushData: countingPush, log, input };

    // One shared ceiling across read + write clients (0 = unlimited).
    const budget = new RequestBudget(input.maxUpstreamRequests);
    if (input.maxUpstreamRequests > 0) {
        log.info(`Upstream request budget: max ${input.maxUpstreamRequests} request(s) this run.`);
    }

    const readClient = createReadClient(
        {
            maxRetries: input.maxRetries,
            baseDelayMs: input.retryBaseDelayMs,
            maxDelayMs: input.retryMaxDelayMs,
        },
        budget,
    );

    let writeUpstreamRequests = 0;
    let stoppedEarly = false;

    // READ
    if (input.listIds.length) {
        try {
            await runRead(input, readClient, ctx);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                spendingLimitReached = true;
                log.info('Charge limit reached during read — stopping further collection.');
            } else if (error instanceof FreeTierLimitReachedError) {
                freeTierCapped = true;
                log.info('Free-tier sample cap reached during read — stopping further collection.');
            } else {
                const msg = error instanceof Error ? error.message : String(error);
                errors.push(`read: ${msg}`);
                log.error(`Read mode failed: ${msg}`);
            }
        }
    }

    // MANAGE (skip if PPE budget already exhausted during read)
    if (modes.includes('manage') && !spendingLimitReached) {
        const writeClient = createWriteClient({
            authToken: input.authToken,
            ct0: input.ct0,
            userProxy: input.userProxy,
            retry: {
                maxRetries: input.maxRetries,
                baseDelayMs: input.retryBaseDelayMs,
                maxDelayMs: input.retryMaxDelayMs,
            },
            budget,
        });
        const state = newRunState();
        try {
            await runManage(input, writeClient, ctx, state);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                spendingLimitReached = true;
                log.info('Charge limit reached during manage — stopping further actions.');
            } else if (error instanceof FreeTierLimitReachedError) {
                freeTierCapped = true;
                log.info('Free-tier sample cap reached during manage — stopping further actions.');
            } else {
                const msg = error instanceof Error ? error.message : String(error);
                errors.push(`manage: ${msg}`);
                log.error(`Manage mode failed: ${msg}`);
            }
        }
        writeUpstreamRequests = writeClient.upstreamRequestCount;
        stoppedEarly = state.stopped;
    }

    // A hit budget means the run stopped short of what was requested.
    if (budget.exhausted) {
        stoppedEarly = true;
        log.warning(
            `Stopped early — reached the upstream request budget (maxUpstreamRequests=${input.maxUpstreamRequests}). ` +
                `Raise it (or set 0 for unlimited) to collect more.`,
        );
    }

    if (spendingLimitReached) {
        stoppedEarly = true;
    }

    if (freeTierCapped) {
        stoppedEarly = true;
    }

    return {
        mode: modes,
        listCount: input.listIds.length,
        recordCounts,
        operationCounts,
        statusCounts,
        recordsPushed,
        spendingLimitReached,
        paywall,
        freeTierCapped,
        upstreamRequestCount: readClient.upstreamRequestCount + writeUpstreamRequests,
        stoppedEarly,
        errors,
    };
}
