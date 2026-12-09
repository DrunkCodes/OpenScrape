/**
 * Runner orchestrator for the Product Hunt Real-Time Data actor.
 *
 * Order: normalize input → validate → free-tier gate → run enabled modes.
 * Every record streams through the push callback (dataset write + charge +
 * optional webhook) as it is collected, so RAM stays light on long runs.
 * All user-facing failure text goes through the safe-log choke point.
 */

import { runTopLaunches } from './features/topLaunches.js';
import { runKeywordSearch } from './features/keywordSearch.js';
import { runCategoryBrowse } from './features/categoryBrowse.js';
import { runProductUrls } from './features/productUrls.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { applyFreeTier, type AppliedPaywall } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { safeErrorMessage, UserFacingError } from './utils/safeLog.js';
import { sendWebhook } from './utils/webhook.js';
import type { PhClient } from './utils/phClient.js';
import type {
    DatasetRecord,
    NormalizedInput,
    PaywallSummary,
    RunActorResult,
    RunContext,
} from './types.js';

/** Modes that will actually do work for this input. */
export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableTopLaunches) features.push('top_launches');
    if (input.enableSearch && input.searchKeywords.length) features.push('keyword_search');
    if (input.enableCategoryBrowse && input.categories.length) features.push('category_browse');
    if (input.enableProductUrls && input.productUrls.length) features.push('product_urls');
    if (input.enableProductDetails) features.push('product_details');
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
    const hasMode =
        input.enableTopLaunches ||
        (input.enableSearch && input.searchKeywords.length > 0) ||
        (input.enableCategoryBrowse && input.categories.length > 0) ||
        (input.enableProductUrls && input.productUrls.length > 0);
    if (!hasMode) {
        throw new UserFacingError(
            'Nothing to collect. Enable at least one mode (Top Launches, Keyword Search with keywords, Category Browse with categories, or Product URLs).',
        );
    }
    if (input.enableSearch && !input.searchKeywords.length) {
        throw new UserFacingError('Keyword Search is enabled but no keywords were provided.');
    }
    if (input.enableCategoryBrowse && !input.categories.length) {
        throw new UserFacingError('Category Browse is enabled but no categories were provided.');
    }
    if (input.enableProductUrls && !input.productUrls.length) {
        throw new UserFacingError('Product URLs is enabled but no URLs were provided.');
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
    rawInput: Parameters<typeof normalizeInput>[0],
    client: PhClient,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users — runs right
    // after input validation, before any collection work or per-result charging.
    // The gate applies to the run's total output across all enabled modes.
    const requestedTotal = Math.max(
        input.enableTopLaunches ? input.topLaunchesMaxResults : 0,
        0,
    ) +
        (input.enableSearch ? input.searchMaxResults * input.searchKeywords.length : 0) +
        (input.enableCategoryBrowse ? input.categoryMaxResults * input.categories.length : 0) +
        (input.enableProductUrls ? input.productUrls.length : 0);

    const paywall = applyFreeTier(requestedTotal);
    const freeCap = paywall.effectiveMaxItems;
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
    log.info(`Enabled modes: ${enabled.join(', ')}`);
    log.info(
        `Per-mode caps: top launches ${input.enableTopLaunches ? input.topLaunchesMaxResults : 'off'}` +
            `, keyword ${input.enableSearch ? `${input.searchMaxResults}/keyword` : 'off'}` +
            `, category ${input.enableCategoryBrowse ? `${input.categoryMaxResults}/category` : 'off'}` +
            `, product URLs ${input.enableProductUrls ? input.productUrls.length : 'off'}.`,
    );
    if (paywall.limited) {
        log.info(`Free-tier cap in effect: at most ${freeCap} results across all modes.`);
    }
    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — every row is saved to the dataset and also delivered to your URL.`,
        );
    }

    const state = new RunState(freeCap);
    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            // Atomically dedupe + reserve one global output slot ('dupe' skips
            // silently so parallel workers don't double-export a launch).
            if ((await state.claimSlot(dedupeKey)) !== 'ok') return true;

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
        // Top launches first (the default mode), then other enabled modes.
        if (input.enableTopLaunches && (await state.canContinue())) {
            await runTopLaunches(input, client, ctx, state);
        }
        if (input.enableSearch && input.searchKeywords.length && (await state.canContinue())) {
            await runKeywordSearch(input, client, ctx, state);
        }
        if (input.enableCategoryBrowse && input.categories.length && (await state.canContinue())) {
            await runCategoryBrowse(input, client, ctx, state);
        }
        if (input.enableProductUrls && input.productUrls.length && (await state.canContinue())) {
            await runProductUrls(input, client, ctx, state);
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

    const totalPushed = await state.getTotalPushed();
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
