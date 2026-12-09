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
import { runListingDetailsFeature } from './features/listingDetails.js';
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, PushOutcome, RunLogger, RunSummary } from './types.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';
import type { ChamberClient } from './utils/chamberofcommerceClient.js';
import { LogMessages } from './utils/actorLog.js';
import { maxRunChargeUsd } from './utils/ppeCharge.js';
import { RunState } from './utils/runState.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableListingDetails) features.push('listing_details');
    if (input.enableReviews) features.push('reviews');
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

function isDirectoryUrl(url: string): boolean {
    try {
        return /(^|\.)chamberofcommerce\.com$/i.test(new URL(url).hostname);
    } catch {
        return false;
    }
}

export function validateInput(input: NormalizedInput): void {
    const collectionFeatures = getEnabledFeatures(input).filter(
        (feature) => feature !== 'lead_details' && feature !== 'reviews',
    );
    if (!collectionFeatures.length) {
        throw new Error(
            'No features enabled. Enable at least one feature checkbox (Search, Listing Details, or Scrape By URL).',
        );
    }

    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error(
            'Search is enabled but no search tasks are defined. Add at least one keyword + location row (e.g. "plumber" + "Austin, TX").',
        );
    }

    if (input.enableListingDetails && !input.listingUrls.length && !input.listingIds.length) {
        throw new Error('Listing Details is enabled but listingUrls and listingIds are both empty.');
    }

    if (input.enableReviews && !input.enableListingDetails) {
        throw new Error('Reviews is enabled but Listing Details is not. Reviews are collected for the listings you request.');
    }

    if (input.enableScrapeByUrl) {
        if (!input.scrapeUrls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of input.scrapeUrls) {
            if (!isDirectoryUrl(url)) {
                throw new Error(`Invalid directory URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https address.');
    }
}

export async function runActor(
    rawInput: Record<string, unknown>,
    client: ChamberClient,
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
                    `free accounts are not allowed to run it. ` +
                    `Upgrade your Apify plan to access live Chamber of Commerce data.`,
            );
        } else if (paywall.limited) {
            log.warning(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} this run${tier}. ` +
                    `Upgrade to a paid Apify plan to get full, unlimited data.`,
            );
        } else {
            log.info('Paying user — full output.');
        }
    } else {
        log.info('Local run detected — no platform caps applied.');
    }

    const paywallObj: PaywallOutput = paywallOutput(paywall);

    // Blocked free user (FREE_TIER_MODE=block): stop before any work or charging.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            tasksRequested: input.searchTasks.length,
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
    log.info(LogMessages.region('US'));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat));
    }
    log.info(
        `Max items: ${input.maxItems}` +
            (input.enableLeadDetails
                ? ' — lead details are enabled; every business is exported (adds a little extra time per business).'
                : ''),
    );

    // Warm the session in the background: collection starts immediately, and
    // the first catalog page awaits the same shared warm-up promise.
    void client.warmUp().catch(() => undefined);

    let spendingLimitReached = false;
    let saveFailed = false;
    const errors: string[] = [];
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
        if (input.enableListingDetails && (await state.canContinue(input.maxItems))) {
            await runListingDetailsFeature(input, client, ctx, state, input.maxItems);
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
        tasksRequested: input.searchTasks.length,
        tasksCompleted,
        leadDetailsEnabled: input.enableLeadDetails,
        errors,
        spendingLimitReached,
        saveFailed,
        paywall: paywallObj,
    };
}
