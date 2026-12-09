/**
 * Runner orchestrator for the Zillow Real-Time Data Scraper.
 *
 * Order: normalize input → validate → free-tier gate → run enabled features.
 * Every record streams through the push callback (dataset write + charge +
 * optional webhook) as it is collected, so RAM stays light on long runs.
 * All user-facing failure text goes through the safe-log choke point.
 */

import { runSearchFeature } from './features/search.js';
import { fetchPropertyDetails, fetchPropertyDetailsByUrl } from './features/propertyDetails.js';
import { fetchAgentDetails, fetchAgentDetailsByUrl } from './features/agentDetails.js';
import { normalizeInput } from './normalizeInput.js';
import { extractZpid, extractAgentId } from './utils/parse.js';
import { RunState } from './utils/runState.js';
import { applyFreeTier, type AppliedPaywall } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { safeErrorMessage, UserFacingError } from './utils/safeLog.js';
import { sendWebhook } from './utils/webhook.js';
import type { ZillowClient } from './utils/zillowClient.js';
import type {
    ActorInput,
    DatasetRecord,
    NormalizedInput,
    PaywallSummary,
    RunActorResult,
    RunContext,
} from './types.js';

/** Features that will actually do work for this input. */
export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch && input.searchLocations.length) features.push('search');
    if (input.enablePropertyDetails && (input.propertyUrls.length || input.propertyIds.length)) {
        features.push('property_details');
    }
    if (input.enableAgentDetails && (input.agentUrls.length || input.agentIds.length)) {
        features.push('agent_details');
    }
    if (input.enableLeadDetails) features.push('lead_details');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: NormalizedInput): void {
    const hasTarget =
        input.searchLocations.length > 0 ||
        input.propertyUrls.length > 0 ||
        input.propertyIds.length > 0 ||
        input.agentUrls.length > 0 ||
        input.agentIds.length > 0;
    if (!hasTarget) {
        throw new UserFacingError(
            'Nothing to collect. Add at least one search location, property URL, or agent profile URL.',
        );
    }
    if (
        input.enableAgentDetails &&
        !input.agentUrls.length &&
        !input.agentIds.length &&
        !input.searchLocations.length
    ) {
        throw new UserFacingError('Agent profiles is enabled but no agent profile URLs were provided.');
    }
    if (input.maxItems < 1) {
        throw new UserFacingError('Max total items must be at least 1.');
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new UserFacingError('Webhook URL is not valid. Enter a full URL including the domain.');
    }
}

function toPaywallSummary(pw: AppliedPaywall): PaywallSummary {
    return {
        detected: pw.detected,
        isPaying: pw.isPaying,
        pricingTier: pw.pricingTier,
        blocked: pw.blocked,
        limited: pw.limited,
        mode: pw.mode,
        freeTierMaxItems: pw.freeTierMaxItems,
    };
}

/** Log the gate result once, up front — transparency for the user. */
function logPaywall(pw: AppliedPaywall, log: RunContext['log']): void {
    if (!pw.detected) {
        log.info('Free-tier gate: not applicable — running without gating.');
        return;
    }
    const tier = pw.pricingTier ? ` (tier: ${pw.pricingTier})` : '';
    if (pw.blocked) {
        log.warning(
            `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                `free accounts are not allowed to run it. ` +
                `Upgrade your Apify plan to access the data.`,
        );
        return;
    }
    if (pw.limited) {
        log.warning(
            `Free tier active — results capped at ${pw.freeTierMaxItems} for this run${tier}. ` +
                `Upgrade to a paid Apify plan to get full, unlimited data.`,
        );
        return;
    }
    log.info(`Paying user — full output.${tier}`);
}

/** Outer push callback: return `false` when the spend budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: ZillowClient,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users — runs right
    // after input validation, before any collection work or per-result charging.
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;
    logPaywall(paywall, log);

    const paywallSummary = toPaywallSummary(paywall);

    // Blocked free user (FREE_TIER_MODE=block): stop early with an empty summary.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            enabledFeatures: [],
            errors: [],
            spendingLimitReached: false,
            paywall: paywallSummary,
            finishedAt: new Date().toISOString(),
        };
    }

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);
    log.info(`Max items: ${input.maxItems}`);
    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — every row is saved to the dataset and also delivered to your URL.`,
        );
    }

    const state = new RunState(input.maxItems);
    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            if (state.claimSlot(dedupeKey) === 'stop') return false;

            // Belt & braces: never let internal payload fields leak into the dataset.
            const copy = { ...(record as unknown as Record<string, unknown>) };
            delete copy.rawData;
            delete copy.raw;

            const canContinue = await pushData(copy as unknown as DatasetRecord);

            if (input.webhookUrl) {
                await sendWebhook(
                    copy as unknown as DatasetRecord,
                    input.webhookUrl,
                    input.webhookFormat,
                    log.warning,
                );
            }

            if (canContinue === false) {
                spendingLimitReached = true;
                log.info('Spending limit for this run reached — finishing gracefully.');
            }
            return canContinue !== false;
        },
        log,
    };

    const errors: string[] = [];

    try {
        // Location search (includes per-property enrichment when details are on).
        if (input.enableSearch && state.canContinue()) {
            await runSearchFeature(input, client, ctx, state);
        }
        // Standalone property URLs / IDs.
        if (input.enablePropertyDetails && state.canContinue()) {
            await runStandalonePropertyDetails(input, client, ctx, state);
        }
        // Standalone agent profiles.
        if (input.enableAgentDetails && state.canContinue()) {
            await runStandaloneAgentDetails(input, client, ctx, state);
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('Spending limit for this run reached — export finished gracefully.');
        } else {
            const msg = safeErrorMessage(error);
            errors.push(msg);
            log.error(`Run stopped: ${msg}`);
        }
    }

    const totalPushed = state.getTotalPushed();
    log.info(`Run complete — ${totalPushed} record(s).`);

    return {
        totalPushed,
        enabledFeatures: enabled,
        errors,
        spendingLimitReached,
        paywall: paywallSummary,
        finishedAt: new Date().toISOString(),
    };
}

/**
 * Collect details for explicitly provided property URLs and IDs.
 * Every successfully collected property is exported; unavailable ones are skipped.
 */
async function runStandalonePropertyDetails(
    input: NormalizedInput,
    client: ZillowClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.propertyUrls;
    for (let i = 0; i < urls.length; i++) {
        if (!state.canContinue()) break;
        const url = urls[i];
        const zpid = extractZpid(url);
        const dedupeKey = zpid || url;
        if (state.claimSlot(dedupeKey) === 'dupe') continue;
        try {
            const details = await fetchPropertyDetailsByUrl(client, url);
            if (details) {
                const ok = await ctx.pushData(details, `property:${dedupeKey}`);
                if (!ok) break;
            }
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.error(`Property ${i + 1} could not be collected: ${safeErrorMessage(error)}`);
        }
    }

    const ids = input.propertyIds;
    for (let i = 0; i < ids.length; i++) {
        if (!state.canContinue()) break;
        const zpid = extractZpid(ids[i]) || ids[i];
        if (state.claimSlot(zpid) === 'dupe') continue;
        try {
            const details = await fetchPropertyDetails(client, zpid);
            if (details) {
                const ok = await ctx.pushData(details, `property:${zpid}`);
                if (!ok) break;
            }
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.error(`Property ${i + 1} could not be collected: ${safeErrorMessage(error)}`);
        }
    }
}

/** Collect agent profiles for explicitly provided URLs and IDs. */
async function runStandaloneAgentDetails(
    input: NormalizedInput,
    client: ZillowClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.agentUrls;
    for (let i = 0; i < urls.length; i++) {
        if (!state.canContinue()) break;
        const url = urls[i];
        const agentId = extractAgentId(url);
        const dedupeKey = agentId || url;
        if (state.claimSlot(dedupeKey) === 'dupe') continue;
        try {
            const details = await fetchAgentDetailsByUrl(client, url, input.enableLeadDetails);
            if (details) {
                const ok = await ctx.pushData(details, `agent:${dedupeKey}`);
                if (!ok) break;
            }
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.error(`Agent profile ${i + 1} could not be collected: ${safeErrorMessage(error)}`);
        }
    }

    const ids = input.agentIds;
    for (let i = 0; i < ids.length; i++) {
        if (!state.canContinue()) break;
        const agentId = extractAgentId(ids[i]) || ids[i];
        if (state.claimSlot(agentId) === 'dupe') continue;
        try {
            const details = await fetchAgentDetails(client, agentId, input.enableLeadDetails);
            if (details) {
                const ok = await ctx.pushData(details, `agent:${agentId}`);
                if (!ok) break;
            }
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.error(`Agent profile ${i + 1} could not be collected: ${safeErrorMessage(error)}`);
        }
    }
}
