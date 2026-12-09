/**
 * Validate input, run the directory search + URL scraping, aggregate a summary.
 *
 * Key properties:
 *  - Results stream to the dataset one page-chunk at a time (low RAM on long runs).
 *  - "Lead details" ENRICHES every record — it never filters rows out. Output
 *    count stays predictable regardless of how many businesses have details.
 *  - Free-tier gate (utils/paywall.ts) is applied before any scraping work and
 *    before any per-result charging.
 */
import { runSearchFeature } from './features/search.js';
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, RunLogger, RunSummary } from './types.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';
import type { HaClient } from './utils/haClient.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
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
    const enabled = getEnabledFeatures(input).filter((f) => f !== 'lead_details');
    if (!enabled.length) {
        throw new Error('No features enabled. Enable search (with category + location) or provide profile URLs.');
    }

    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error('Search is enabled but no search tasks are defined. Add at least one trade + city row to the task table (city must include the state, e.g. "Austin, TX"), or turn on Simple search and fill the trade and cities fields.');
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Scrape By URL is enabled but the URL list is empty.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https address.');
    }
}

export async function runActor(
    rawInput: Record<string, unknown>,
    client: HaClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput as never);
    validateInput(input);

    // ── Free-tier gate: applied BEFORE any scraping work or charging ─────────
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

    // Blocked free user (FREE_TIER_MODE=block): stop before any work or charging.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            tasksRequested: input.searchTasks.length,
            tasksCompleted: 0,
            leadDetailsEnabled: input.enableLeadDetails,
            errors: [],
            spendingLimitReached: false,
            paywall: paywallOutput(paywall),
        };
    }

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    if (input.webhookUrl) {
        log.info(`Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`);
    }
    log.info(
        `Max items: ${input.maxItems}` +
            (input.enableLeadDetails ? ' — lead details are enabled; every business is exported (adds a little extra time per business).' : ''),
    );

    const paywallObj: PaywallOutput = paywallOutput(paywall);

    let spendingLimitReached = false;
    const errors: string[] = [];
    let totalPushed = 0;
    let tasksCompleted = 0;

    const ctx = {
        state: {
            canContinue: () => !spendingLimitReached,
        },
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
        webhook: {
            url: input.webhookUrl,
            format: input.webhookFormat,
        },
        paywall: paywallObj,
    };

    try {
        if (input.enableSearch && input.searchTasks.length) {
            await runSearchFeature(input, client, ctx);
            tasksCompleted += input.searchTasks.filter(Boolean).length;
        }
        if (input.enableScrapeByUrl && input.scrapeUrls.length && !spendingLimitReached) {
            await runScrapeByUrlFeature(input, client, ctx);
        }
    } catch (err) {
        // Fixed user-facing sentence only — never the raw error.
        errors.push('Part of the run could not be completed. Try again shortly.');
        log.error('Part of the run could not be completed. Try again shortly.');
    }

    return {
        totalPushed,
        tasksRequested: input.searchTasks.length,
        tasksCompleted,
        leadDetailsEnabled: input.enableLeadDetails,
        errors,
        spendingLimitReached,
        paywall: paywallObj,
    };
}
