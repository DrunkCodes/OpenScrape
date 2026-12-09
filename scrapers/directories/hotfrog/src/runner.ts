/**
 * Validate input, run the directory search + URL scraping, aggregate a summary.
 *
 * Key properties:
 *  - Results stream to the dataset one page-chunk at a time (low RAM on long runs).
 *  - "Lead details" ENRICHES every record — it never filters rows out. Output
 *    count stays predictable regardless of how many businesses have details.
 *  - Free-tier gate (utils/paywall.ts) is applied before any collection work and
 *    before any per-result charging.
 */
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { runSearchFeature } from './features/search.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, RunLogger, RunSummary } from './types.js';
import { LogMessages } from './utils/actorLog.js';
import type { HotfrogClient } from './utils/hotfrogClient.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';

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
        throw new Error('No features enabled. Enable business search (with keyword + location) or provide profile URLs.');
    }

    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error(
            'Search is enabled but no search tasks are defined. Add at least one keyword + location row to the task table (city must include the state, e.g. "Austin, TX", or use "US"), or turn on Simple search and fill the keyword and cities fields.',
        );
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
    client: HotfrogClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput as never);
    validateInput(input);

    // ── Free-tier gate: applied BEFORE any collection work or charging ─────────
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(LogMessages.freeTierBlocked(tier));
        } else if (paywall.limited) {
            log.warning(LogMessages.freeTierCapped(paywall.freeTierMaxItems ?? 2, tier));
        } else {
            log.info(LogMessages.payingUser);
        }
    } else {
        log.info(LogMessages.localRun);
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
    log.info(LogMessages.enabledFeatures(enabled));

    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat));
    }
    log.info(LogMessages.maxItems(input.maxItems, input.enableLeadDetails));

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
                log.info(LogMessages.spendingLimitReached);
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
    } catch {
        errors.push(LogMessages.runIncomplete);
        log.error(LogMessages.runIncomplete);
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
