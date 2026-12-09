/**
 * Runner orchestrator: input validation, free-tier gate, streaming dataset
 * push (each row is written as it is collected, with webhook delivery and
 * pay-per-event charging), and the run summary written to OUTPUT.
 */

import type {
    ActorInput,
    DatasetRecord,
    NormalizedInput,
    RunContext,
    RunLogger,
    RunSummary,
} from './types.js';
import { runSearchFeature } from './features/search.js';
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { DEFAULT_RUN_MAX_ITEMS, normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import type { GelbeSeitenClient } from './utils/gelbeSeitenClient.js';
import { applyFreeTier } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';

export class SpendingLimitReachedError extends Error {
    constructor() {
        super('Spending limit reached');
        this.name = 'SpendingLimitReachedError';
    }
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableCitySearch && input.cityTasks.length) features.push('city_search');
    if (input.enableKeywordSearch && input.keywordTasks.length) features.push('keyword_search');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableListingDetails) features.push('listing_details');
    if (input.enableLeadDetails) features.push('lead_details');
    if (input.enableReviews) features.push('reviews');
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
    const enabled = getEnabledFeatures(input).filter(
        (f) => f !== 'listing_details' && f !== 'lead_details' && f !== 'reviews',
    );
    // Feature-level errors first, so a switched-on group with missing rows
    // gets its own precise message instead of a generic one.
    if (input.citySearchExplicit && !input.cityTasks.length) {
        throw new Error(
            'City search is on but no task is set. Add a row under "City search tasks" with a category (e.g. "steuerberater") and a city (e.g. "berlin"), or turn the group off.',
        );
    }
    if (input.enableKeywordSearch && !input.keywordTasks.length) {
        throw new Error(
            'Keyword search is on but the keyword list is empty. Add a row under "Keyword search tasks" (e.g. "steuerberater").',
        );
    }
    if (!enabled.length) {
        throw new Error(
            'No features enabled. Add a row under "City search tasks" or "Keyword search tasks", or enable Listing URLs with a URL.',
        );
    }
    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Listing URLs is enabled but the URL list is empty.');
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: GelbeSeitenClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunLogger,
): Promise<RunSummary> {
    const started = Date.now();
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier gate: hooked in early, before any collection or charging. ──
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.isPaying) {
            log.info(`Paying user — full output.`);
        } else if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                    `free accounts cannot export results. ` +
                    `Upgrade your Apify plan to get full, unlimited data.`,
            );
        } else {
            log.warning(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} per run${tier}. ` +
                    `Upgrade to a paid Apify plan to get full, unlimited data.`,
            );
        }
    }

    const errors: string[] = [];

    // Blocked free user: exit with an empty summary before any collection.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            durationMs: Date.now() - started,
            errors,
            spendingLimitReached: false,
            notes: [],
            paywall: {
                detected: paywall.detected,
                isPaying: paywall.isPaying,
                pricingTier: paywall.pricingTier,
                limited: paywall.limited,
                blocked: paywall.blocked,
                freeTierMaxItems: paywall.freeTierMaxItems,
            },
        };
    }

    const state = new RunState(input.maxItems);
    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) throw new SpendingLimitReachedError();
            const canContinue = await pushData(record);
            if (!canContinue) {
                spendingLimitReached = true;
                log.info('User spending limit reached — stopping collection to avoid unpaid work.');
            }
            // Deliver the webhook after the record is saved (best-effort).
            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }
            return canContinue;
        },
        log,
    };

    log.info(`Enabled features: ${getEnabledFeatures(input).join(', ')}`);
    // Only mention the run limit when something configured it below the default
    // (a free-tier cap is already reported by the paywall warning above).
    if (input.maxItems < DEFAULT_RUN_MAX_ITEMS && paywall.isPaying) {
        log.info(`Run limit: ${input.maxItems} row(s) total, across all features.`);
    }
    if (input.webhookUrl) {
        log.info(`Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`);
    }

    try {
        if (input.enableSearch) await runSearchFeature(input, client, ctx, state);
        if (input.enableScrapeByUrl) await runScrapeByUrlFeature(input, client, ctx, state);
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — run finished gracefully.');
        } else {
            errors.push(error instanceof Error ? error.message : String(error));
            log.error(error instanceof Error ? error.message : String(error));
        }
    }

    return {
        totalPushed: state.getTotalPushed(),
        durationMs: Date.now() - started,
        errors,
        spendingLimitReached,
        notes: state.getNotes(),
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            limited: paywall.limited,
            blocked: paywall.blocked,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
    };
}
