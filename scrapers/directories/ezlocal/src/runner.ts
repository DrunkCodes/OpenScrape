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
import type { EzlocalClient } from './utils/ezlocalClient.js';
import { applyFreeTier } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import { safeErrorMessage } from './utils/safeLog.js';

export class SpendingLimitReachedError extends Error {
    constructor() {
        super('Spending limit reached');
        this.name = 'SpendingLimitReachedError';
    }
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableListingDetails) features.push('listing_details');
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
    const enabled = getEnabledFeatures(input).filter((f) => f !== 'listing_details' && f !== 'lead_details');
    if (!enabled.length) {
        throw new Error(
            'No features enabled. Turn on Business search (and add a keyword + market) or provide company URLs.',
        );
    }
    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error(
            'Business search is enabled but no search task is set. Add a row under "Search tasks" with a keyword and a market in "City, ST" format (e.g. "New York, NY").',
        );
    }
    for (const task of input.searchTasks) {
        if (!task.keyword) {
            throw new Error('Every search task needs a keyword — what to look for, e.g. "plumber".');
        }
        if (!task.location) {
            throw new Error('Every search task needs a market in "City, ST" format (e.g. "New York, NY").');
        }
    }
    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Business URLs is enabled but the URL list is empty.');
    }
    if (input.maxItems < 1) {
        throw new Error('maxItems must be at least 1.');
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: EzlocalClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunLogger,
): Promise<RunSummary> {
    const started = Date.now();
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier gate: hooked in early, before any collection or charging. ──
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;
    // A free-tier cap is already explained by the paywall warning — the features
    // must not repeat it as a "run limit" the user could raise in the input.
    input.paywallLimited = paywall.limited;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.isPaying) {
            log.info('Paying user — full output.');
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
            // Single choke point: an unexpected error is never surfaced raw —
            // it can embed URLs, hosts, and identity details.
            const message = safeErrorMessage(error);
            errors.push(message);
            log.error(message);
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
