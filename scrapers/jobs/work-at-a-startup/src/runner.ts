/**
 * Runner orchestrator for the Work at a Startup Real-Time Data actor.
 *
 * Order: normalize input → validate → free-tier gate → run enabled features.
 * Every record streams through the push callback (dataset write + charge +
 * optional webhook) as it is finalized, so RAM stays light on long runs.
 * All user-facing failure text goes through the safe-log choke point.
 */

import { buildListingTasks, runJobsFeed } from './features/jobsFeed.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import { LogMessages } from './utils/actorLog.js';
import { RunState } from './utils/runState.js';
import { applyFreeTier, type AppliedPaywall } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { safeErrorMessage, UserFacingError } from './utils/safeLog.js';
import { sendWebhook } from './utils/webhook.js';
import type { WorkAtAStartupClient } from './utils/workAtAStartupClient.js';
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
    if (input.enableJobs) features.push('jobs');
    if (input.enableCompanies) features.push('companies');
    if (input.enableScrapeByUrl && (input.jobUrls.length || input.companyUrls.length)) {
        features.push('scrape_by_url');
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
        input.enableJobs ||
        input.enableCompanies ||
        (input.enableScrapeByUrl && (input.jobUrls.length > 0 || input.companyUrls.length > 0));
    if (!hasTarget) {
        throw new UserFacingError(
            'Nothing to collect. Enable Jobs or Companies, or add at least one job or company URL.',
        );
    }
    if (input.enableScrapeByUrl && !input.jobUrls.length && !input.companyUrls.length) {
        throw new UserFacingError(
            'Scrape by URL is enabled but no job or company URLs were provided.',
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
        log.info(LogMessages.gateSkipped);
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

/**
 * Upper bound on rows a single run can export when the user sets no section
 * caps (0 = uncapped per section). Keeps runaway inputs bounded.
 */
const RUN_BUDGET_CAP = 50_000;

/**
 * Effective global cap for this run, derived from the section caps.
 * Jobs are capped per board view, so the jobs budget is the per-view cap
 * times the number of views this run will collect.
 */
function deriveRunBudget(input: NormalizedInput): number {
    let total = 0;
    if (input.enableJobs) {
        const views = Math.max(1, buildListingTasks(input).length);
        total += input.feedMaxJobs > 0 ? input.feedMaxJobs * views : RUN_BUDGET_CAP;
    }
    if (input.enableCompanies) {
        total += input.feedMaxCompanies > 0 ? input.feedMaxCompanies : RUN_BUDGET_CAP;
    }
    if (input.enableScrapeByUrl) {
        total += input.jobUrls.length + input.companyUrls.length;
    }
    return Math.min(total, RUN_BUDGET_CAP);
}

/** Outer push callback: return `false` when the spend budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: WorkAtAStartupClient,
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
    log.info(LogMessages.featuresEnabled(enabled));
    const jobsLabel = input.enableJobs
        ? input.feedMaxJobs > 0
            ? `${input.feedMaxJobs}/view`
            : 'no cap'
        : 'off';
    const companiesLabel = input.enableCompanies
        ? input.feedMaxCompanies > 0
            ? String(input.feedMaxCompanies)
            : 'no cap'
        : 'off';
    log.info(LogMessages.runBudget(maxItems, jobsLabel, companiesLabel));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat));
    }

    const state = new RunState(maxItems);
    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            if (!state.canContinue()) return false;

            const copy = { ...(record as unknown as Record<string, unknown>) };
            delete copy.rawData;
            delete copy.raw;

            const canContinue = await pushData(copy as unknown as DatasetRecord);
            state.markPushed(dedupeKey);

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
                log.info(LogMessages.spendingLimitReached);
            }
            return canContinue !== false;
        },
        log,
    };

    const errors: string[] = [];

    try {
        if ((input.enableJobs || input.enableCompanies) && state.canContinue()) {
            await runJobsFeed(input, client, ctx, state);
        }
        if (input.enableScrapeByUrl && state.canContinue()) {
            await runScrapeByUrl(input, client, ctx, state);
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info(LogMessages.spendingLimitWrite);
        } else {
            const msg = safeErrorMessage(error);
            errors.push(msg);
            log.error(`Run stopped: ${msg}`);
        }
    }

    const totalPushed = state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    return {
        totalPushed,
        enabledFeatures: enabled,
        errors,
        spendingLimitReached,
        paywall: paywallSummary,
        finishedAt: new Date().toISOString(),
    };
}
