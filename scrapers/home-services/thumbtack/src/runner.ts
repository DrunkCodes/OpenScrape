/**
 * Validate input, apply the free-tier gate, run the enabled features, and
 * aggregate a summary.
 *
 * Key properties:
 *  - Results stream to the dataset as they are collected (low RAM on long runs).
 *  - "Lead details" ENRICHES every record — it never filters rows out. Output
 *    count stays predictable regardless of how many pros have details.
 *  - The free-tier gate is applied before any collection and before any
 *    per-result charging.
 */
import { runProDetails } from './features/proDetails.js';
import { runProSearch } from './features/proSearch.js';
import { runReviews } from './features/reviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, RunLogger, RunSummary } from './types.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';
import { RunState } from './utils/runState.js';
import { safeFailureMessage } from './utils/safeLog.js';
import { ValidationError } from './utils/validationError.js';
import type { ThumbtackClient } from './utils/thumbtackClient.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableProSearch) features.push('pro_search');
    if (input.enableLeadDetails) features.push('lead_details');
    if (input.enableProDetails) features.push('pro_details');
    if (input.enableReviews) features.push('reviews');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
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

/** Every enabled feature must have the fields it needs — errors are specific. */
export function validateInput(input: NormalizedInput): void {
    const discoveryFeatures: string[] = [];
    if (input.enableProSearch) discoveryFeatures.push('pro_search');
    if (input.enableProDetails) discoveryFeatures.push('pro_details');
    if (input.enableReviews) discoveryFeatures.push('reviews');
    if (input.enableScrapeByUrl) discoveryFeatures.push('scrape_by_url');

    if (!discoveryFeatures.length) {
        throw new ValidationError('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableProSearch && !input.searchTasks.length) {
        throw new ValidationError(
            'Pro Search is enabled but no search tasks are defined. Add at least one trade + location row (the location must include the state, e.g. "Austin, TX").',
        );
    }

    if (input.enableProDetails && !input.proUrls.length) {
        throw new ValidationError(
            'Pro Details is enabled but no links were provided. Add at least one pro, city, or category link.',
        );
    }

    if (input.enableReviews && !input.reviewUrls.length && !input.proUrls.length) {
        throw new ValidationError(
            'Reviews is enabled but no links were provided. Add the pro links to read reviews from.',
        );
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new ValidationError('Scrape By URL is enabled but the URL list is empty. Add at least one link.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new ValidationError('Webhook URL must be a valid http or https address.');
    }
}

export async function runActor(
    rawInput: Record<string, unknown>,
    client: ThumbtackClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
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
                    `Upgrade your Apify plan to access the data.`,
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

    if (paywall.blocked) {
        return {
            totalPushed: 0,
            tasksRequested: input.searchTasks.length,
            tasksCompleted: 0,
            leadDetailsEnabled: input.enableLeadDetails,
            errors: [],
            spendingLimitReached: false,
            paywall: paywallObj,
        };
    }

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled: ${enabled.join(', ')}`);
    if (input.webhookUrl) log.info(`Webhook enabled (${input.webhookFormat}).`);
    log.info(`Max items for this run: ${input.maxItems}`);

    const state = new RunState();
    let spendingLimitReached = false;
    const errors: string[] = [];
    let totalPushed = 0;

    const ctx = {
        pushData: async (record: DatasetRecord) => {
            if (spendingLimitReached) return false;
            const canContinue = await pushData(record);
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info('User spending limit reached — stopping further collection to avoid unpaid work.');
            } else {
                totalPushed += 1;
            }
            return canContinue;
        },
        log,
        spendingLimitReached: false,
    };

    const runFeature = async (name: string, fn: () => Promise<void>): Promise<void> => {
        try {
            await fn();
        } catch (error) {
            errors.push(`The ${name} step could not be completed. Try again shortly.`);
            log.error(`The ${name} step could not be completed. ${safeFailureMessage(error)}`);
        }
    };

    // Sessions are warmed before the first feature so item one is never cold.
    await runFeature('session setup', () => client.warmUp());

    if (input.enableProSearch && !spendingLimitReached) {
        await runFeature('pro search', () => runProSearch(input, client, ctx, state));
    }

    if (input.enableProDetails && !spendingLimitReached) {
        await runFeature('pro details', () => runProDetails(input, client, ctx, state));
    }

    if (input.enableReviews && !spendingLimitReached) {
        await runFeature('reviews', () => runReviews(input, client, ctx, state));
    }

    if (input.enableScrapeByUrl && !spendingLimitReached) {
        await runFeature('link collection', () => runScrapeByUrl(input, client, ctx, state));
    }

    return {
        totalPushed,
        tasksRequested: input.searchTasks.length,
        tasksCompleted: input.enableProSearch ? input.searchTasks.length : 0,
        leadDetailsEnabled: input.enableLeadDetails,
        errors,
        spendingLimitReached,
        paywall: paywallObj,
    };
}
