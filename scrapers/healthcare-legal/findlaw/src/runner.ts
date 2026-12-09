/**
 * Validate input, apply the free-tier gate, run the enabled features,
 * and aggregate a run summary.
 */

import { runSearchLawyersFeature } from './features/searchLawyers.js';
import { runSearchFirmsFeature } from './features/searchFirms.js';
import { runLawyerProfileFeature } from './features/lawyerProfile.js';
import { runFirmProfileFeature } from './features/firmProfile.js';
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { normalizeInput, isValidWebhookUrl } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, NormalizedInput, PaywallSummary, RunContext, RunLogger, RunActorResult } from './types.js';
import { applyFreeTier } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { RunState } from './utils/runState.js';
import type { FindLawClient } from './utils/findlawClient.js';

/** Outer push callback: return `false` when the PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearchLawyers && input.searchTasks.length) {
        features.push('lawyer_search');
    }
    if (input.enableSearchFirms && input.firmSearchTasks.length) {
        features.push('firm_search');
    }
    if (input.enableLawyerProfiles && input.lawyerUrls.length) features.push('lawyer_profiles');
    if (input.enableFirmProfiles && input.firmUrls.length) features.push('firm_profiles');
    if (input.enableScrapeByUrl && input.scrapeUrls.length) features.push('scrape_by_url');
    return features;
}

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error(
            'Nothing to do. Turn on Lawyer search with at least one practice area or state, or provide profile URLs.',
        );
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: FindLawClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunActorResult & { paywall: PaywallSummary; errors: string[]; featuresEnabled: string[] }> {
    const started = Date.now();
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ------------------------------------------------------------------
    // Free-tier gate — applied right after input validation, before any
    // collection work and before any per-result charging.
    // ------------------------------------------------------------------
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                    `free accounts cannot run it. Upgrade to a paid Apify plan to get full, unlimited data.`,
            );
        } else if (paywall.limited) {
            log.warning(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} per run${tier}. ` +
                    `Upgrade to a paid Apify plan to get full, unlimited data.`,
            );
        } else {
            log.info('Paying user — full output.');
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): exit with an empty summary.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            durationMs: Date.now() - started,
            spendingLimitReached: false,
            featuresEnabled: getEnabledFeatures(input),
            paywall: {
                detected: paywall.detected,
                isPaying: paywall.isPaying,
                pricingTier: paywall.pricingTier,
                limited: paywall.limited,
                blocked: paywall.blocked,
            },
            errors: [],
        };
    }

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);
    log.info(`Max items: ${input.maxItems}`);
    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`,
        );
    }

    let spendingLimitReached = false;
    const errors: string[] = [];

    // Feature dispatch — each feature checks `state` between items, so a stop
    // signal ends the run promptly and gracefully.
    const state = new RunState(input.maxItems);

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            // Stream straight out — nothing is buffered, so RAM stays light.
            const canContinue = await pushData(record);
            if (canContinue === false) {
                spendingLimitReached = true;
                state.stop();
                log.info(
                    'User spending limit reached — stopping further collection to avoid unpaid work.',
                );
                return false;
            }
            void dedupeKey;
            return true;
        },
        log,
    };

    const guardedCtx: RunContext = {
        ...ctx,
        pushData: async (record, dedupeKey) => {
            const slot = state.claimSlot(dedupeKey);
            if (slot === 'dup') return true; // duplicate — not an error, just skip
            if (slot === 'stop') return false;
            const ok = await ctx.pushData(record, dedupeKey);
            if (!ok) {
                // The write did not land (e.g. spending limit) — keep counts honest.
                state.releaseSlot();
                return false;
            }
            if (input.webhookUrl) {
                const { sendWebhook } = await import('./utils/webhook.js');
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }
            return true;
        },
    };

    try {
        if (enabled.includes('lawyer_search')) {
            await runSearchLawyersFeature(input, client, guardedCtx, state);
        }
        if (state.canContinue() && !spendingLimitReached && enabled.includes('firm_search')) {
            await runSearchFirmsFeature(input, client, guardedCtx, state);
        }
        if (state.canContinue() && !spendingLimitReached && enabled.includes('lawyer_profiles')) {
            await runLawyerProfileFeature(input, client, guardedCtx, state);
        }
        if (state.canContinue() && !spendingLimitReached && enabled.includes('firm_profiles')) {
            await runFirmProfileFeature(input, client, guardedCtx, state);
        }
        if (state.canContinue() && !spendingLimitReached && enabled.includes('scrape_by_url')) {
            await runScrapeByUrlFeature(input, client, guardedCtx, state);
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — the run finished gracefully.');
        } else {
            const msg = error instanceof Error ? error.message : String(error);
            errors.push(msg);
            log.error(`Run failed: ${msg}`);
        }
    }

    const durationMs = Date.now() - started;
    log.info(`Run complete — ${state.getTotalPushed()} records in ${(durationMs / 1000).toFixed(1)}s.`);

    return {
        totalPushed: state.getTotalPushed(),
        durationMs,
        spendingLimitReached,
        featuresEnabled: enabled,
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            limited: paywall.limited,
            blocked: paywall.blocked,
        },
        errors,
    };
}
