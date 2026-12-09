/**
 * Runner orchestrator for Himalayas Real-Time Data.
 *
 * Order: normalize input → validate → free-tier gate → run enabled features.
 * Every record streams through the push callback (dataset write + charge +
 * optional webhook) as it is finalized, so RAM stays light on long runs.
 * All user-facing failure text goes through the safe-log choke point.
 */

import { runJobSearch } from './features/jobSearch.js';
import { runBrowseFeed } from './features/browseFeed.js';
import { runCompanyJobs } from './features/companyJobs.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { applyFreeTier, type AppliedPaywall } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { safeErrorMessage, UserFacingError } from './utils/safeLog.js';
import { sendWebhook } from './utils/webhook.js';
import { LogMessages } from './utils/actorLog.js';
import type { HimalayasClient } from './utils/himalayasClient.js';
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
    if (input.enableJobSearch) features.push('job_search');
    if (input.enableBrowseFeed) features.push('browse_feed');
    if (input.enableCompanyJobs && input.companySlugs.length) features.push('company_jobs');
    if (input.enableScrapeByUrl && input.jobUrls.length) features.push('scrape_by_url');
    if (input.fetchFullDetails) features.push('full_details');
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
        input.enableJobSearch ||
        input.enableBrowseFeed ||
        (input.enableCompanyJobs && input.companySlugs.length > 0) ||
        (input.enableScrapeByUrl && input.jobUrls.length > 0);
    if (!hasTarget) {
        throw new UserFacingError(
            'Nothing to collect. Enable job search or the feed, or add at least one company slug or job URL.',
        );
    }
    if (input.enableCompanyJobs && !input.companySlugs.length) {
        throw new UserFacingError(
            'Company jobs is enabled but no company slugs were provided (e.g. "stripe", "lemon-io").',
        );
    }
    if (input.enableScrapeByUrl && !input.jobUrls.length) {
        throw new UserFacingError(
            'Scrape by URL is enabled but no job URLs were provided.',
        );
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

/** Upper bound on rows a single run can export. Keeps runaway inputs bounded. */
const RUN_BUDGET_CAP = 50_000;

/** Effective global cap for this run, derived from the section caps. */
function deriveRunBudget(input: NormalizedInput): number {
    let total = 0;
    if (input.enableJobSearch) {
        const queries = input.jobKeywords.length || 1;
        total += queries * input.jobsPerQuery;
    }
    if (input.enableBrowseFeed) {
        total += input.feedMaxJobs;
    }
    if (input.enableCompanyJobs) {
        total += input.companySlugs.length * input.jobsPerCompany;
    }
    if (input.enableScrapeByUrl) {
        total += input.jobUrls.length;
    }
    return Math.min(total, RUN_BUDGET_CAP);
}

/** Outer push callback: return `false` when the spend budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: HimalayasClient,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const runBudget = deriveRunBudget(input);

    // Apify Store free-tier gate: cap (or block) non-paying users — runs right
    // after input validation, before any collection work or per-result charging.
    const paywall = applyFreeTier(runBudget);
    const maxItems = paywall.effectiveMaxItems;
    logPaywall(paywall, log);

    const paywallSummary = toPaywallSummary(paywall);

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
    log.info(`Run budget: ${maxItems}`);
    log.info(LogMessages.streamingOutput);
    if (input.webhookUrl) {
        log.info(LogMessages.webhookEnabled);
    }

    const state = new RunState(maxItems);
    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            if (!state.canContinue()) return false;

            const canContinue = await pushData(record);
            state.markPushed(dedupeKey);

            if (input.webhookUrl) {
                await sendWebhook(
                    record,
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
        if (input.enableJobSearch && state.canContinue()) {
            await runJobSearch(input, client, ctx, state);
        }
        if (input.enableBrowseFeed && state.canContinue()) {
            await runBrowseFeed(input, client, ctx, state);
        }
        if (input.enableCompanyJobs && state.canContinue()) {
            await runCompanyJobs(input, client, ctx, state);
        }
        if (input.enableScrapeByUrl && state.canContinue()) {
            await runScrapeByUrl(input, client, ctx, state);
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
    } finally {
        try {
            await client.close();
        } catch {
            /* ignore */
        }
    }

    const totalPushed = state.getTotalPushed();
    log.info(LogMessages.jobRunComplete(totalPushed));

    return {
        totalPushed,
        enabledFeatures: enabled,
        errors,
        spendingLimitReached,
        paywall: paywallSummary,
        finishedAt: new Date().toISOString(),
    };
}
