/**
 * Validate input, run the enabled features, aggregate a summary.
 *
 * Key properties:
 *  - Results stream to the dataset one record at a time (low RAM on long runs).
 *  - Lead details ENRICH every record — they never filter rows out.
 *  - Free-tier gate (utils/paywall.ts) is applied before any collection work
 *    and before any per-result charging.
 */
import { runSearchFeature } from './features/search.js';
import { runCompanyDetailsFeature } from './features/companyDetails.js';
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, PushOutcome, RunLogger, RunSummary } from './types.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';
import type { EuropagesClient } from './utils/europagesClient.js';
import { LogMessages } from './utils/actorLog.js';
import { maxRunChargeUsd } from './utils/ppeCharge.js';
import { isEuropagesUrl } from './utils/slugs.js';

/**
 * A problem with the user's own input. These messages are written for the user,
 * contain no upstream detail, and are shown verbatim.
 */
export class InputError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputError';
    }
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableCompanyDetails) features.push('company_details');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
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
    const collectionFeatures = getEnabledFeatures(input).filter((feature) => feature !== 'lead_details');
    if (!collectionFeatures.length) {
        throw new InputError(
            'No features enabled. Enable at least one feature checkbox (Supplier Search, Company Profiles, or Scrape By URL).',
        );
    }

    if (input.enableSearch && !input.searchTasks.length) {
        throw new InputError(
            'Supplier Search is enabled but no search terms are defined. Add at least one row with what the supplier makes or does (e.g. "adhesive tape", "cnc machining").',
        );
    }

    if (input.enableCompanyDetails && !input.companyUrls.length && !input.companyIds.length) {
        throw new InputError(
            'Company Profiles is enabled but both the company links and company ids lists are empty. Add at least one Europages company link or company id.',
        );
    }

    if (input.enableScrapeByUrl) {
        if (!input.scrapeUrls.length) {
            throw new InputError('Scrape By URL is enabled but the URL list is empty. Add at least one Europages link.');
        }
        for (const url of input.scrapeUrls) {
            if (!isEuropagesUrl(url)) {
                throw new InputError(
                    `Scrape By URL accepts Europages links only. Remove or replace this entry: ${url}`,
                );
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new InputError('Webhook URL must be a valid http or https address.');
    }
}

export async function runActor(
    rawInput: Record<string, unknown>,
    client: EuropagesClient,
    pushData: (record: DatasetRecord) => Promise<PushOutcome>,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput as never);
    validateInput(input);

    // ── Free-tier gate: applied BEFORE any collection work or charging ───────
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data will be exported — ` +
                    'free accounts are not allowed to run it. ' +
                    'Upgrade your Apify plan to access live Europages data.',
            );
        } else if (paywall.limited) {
            log.warning(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} this run${tier}. ` +
                    'Upgrade to a paid Apify plan to get full, unlimited data.',
            );
        } else {
            log.info('Paying user — full output.');
        }
    } else {
        log.info('Local run detected — no platform caps applied.');
    }

    const paywallObj: PaywallOutput = paywallOutput(paywall);

    // Blocked free user (FREE_TIER_MODE=block): stop before any work or charging.
    // Only a run that actually searched has search tasks to report on.
    const tasksRequested = input.enableSearch ? input.searchTasks.length : 0;

    if (paywall.blocked) {
        return {
            totalPushed: 0,
            tasksRequested,
            tasksCompleted: 0,
            leadDetailsEnabled: input.enableLeadDetails,
            errors: [],
            spendingLimitReached: false,
            saveFailed: false,
            paywall: paywallObj,
        };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region('Europe'));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat));
    }
    log.info(
        `Max items: ${input.maxItems}` +
            (input.enableLeadDetails
                ? ' — lead details are enabled; every company is exported (adds a little extra time per company).'
                : ''),
    );

    // Establish the session once; all features reuse it.
    await client.warmUp();

    let spendingLimitReached = false;
    let saveFailed = false;
    const errors: string[] = [];
    const { RunState } = await import('./utils/runState.js');
    const state = new RunState();

    const ctx = {
        pushData: async (record: DatasetRecord, dedupeKey?: string) => {
            const slot = await state.claimSlot(input.maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;
            const outcome = await pushData(record);
            if (outcome.ok) return true;

            // The row never landed — give its slot back so the reported total
            // matches the dataset exactly.
            if (!outcome.saved) await state.releaseSlot(dedupeKey);
            await state.requestStop();

            if (outcome.reason === 'save-failed') {
                saveFailed = true;
                const detail = outcome.detail ?? 'unknown storage error';
                errors.push(detail);
                log.error(LogMessages.saveFailed);
                log.error(LogMessages.saveFailureDetail(detail));
            } else {
                spendingLimitReached = true;
                log.info(LogMessages.spendingLimitReached);
                const maxUsd = maxRunChargeUsd();
                if (maxUsd != null) log.info(LogMessages.chargeLimitDetail(maxUsd));
            }
            return false;
        },
        log,
    };

    let tasksCompleted = 0;

    try {
        if (input.enableSearch && input.searchTasks.length) {
            await runSearchFeature(input, client, ctx, state, input.maxItems);
            tasksCompleted += input.searchTasks.length;
        }
        if (input.enableCompanyDetails && (await state.canContinue(input.maxItems))) {
            await runCompanyDetailsFeature(input, client, ctx, state, input.maxItems);
        }
        if (input.enableScrapeByUrl && (await state.canContinue(input.maxItems))) {
            await runScrapeByUrlFeature(input, client, ctx, state, input.maxItems);
        }
    } catch {
        // Fixed user-facing sentence only — never the raw error.
        errors.push('Part of the run could not be completed. Try again shortly.');
        log.error('Part of the run could not be completed. Try again shortly.');
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    return {
        totalPushed,
        tasksRequested,
        tasksCompleted,
        leadDetailsEnabled: input.enableLeadDetails,
        errors,
        spendingLimitReached,
        saveFailed,
        paywall: paywallObj,
    };
}
