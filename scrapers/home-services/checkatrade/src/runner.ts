/**
 * Validate input, run the enabled features, aggregate a summary.
 *
 * Key properties:
 *  - Results stream to the dataset one chunk at a time (low RAM on long runs).
 *  - Profile & lead details ENRICH every record — they never filter rows out, so
 *    the output count stays predictable regardless of how much detail exists.
 *  - The free-tier gate (utils/paywall.ts) is applied before any collection work
 *    and before any per-result charging.
 */
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { runSearchFeature } from './features/search.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, RunLogger, RunSummary } from './types.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';
import type { CheckatradeClient } from './utils/checkatradeClient.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableProfileDetails) features.push('profile_details');
    if (input.enableContactDiscovery) features.push('contact_discovery');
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
    const discoveryFeatures = getEnabledFeatures(input).filter(
        (f) => f !== 'profile_details' && f !== 'contact_discovery',
    );
    if (!discoveryFeatures.length) {
        throw new Error(
            'No features enabled. Enable Trade & area search (with at least one trade + area row) or provide profile links under Scrape By URL.',
        );
    }

    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error(
            'Trade & area search is enabled but no search tasks are defined. Add at least one row with a trade and a UK area (e.g. "Plumber" + "Bristol"), or turn the feature off.',
        );
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Scrape By URL is enabled but the profile link list is empty.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https address.');
    }
}

export async function runActor(
    rawInput: Record<string, unknown>,
    client: CheckatradeClient,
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
                    'free accounts are not allowed to run it. Upgrade your Apify plan to access the data.',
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

    // Blocked free user (FREE_TIER_MODE=block): stop before any work or charging.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            tasksRequested: input.searchTasks.length,
            tasksCompleted: 0,
            profileDetailsEnabled: input.enableProfileDetails,
            contactDiscoveryEnabled: input.enableContactDiscovery,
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
            (input.enableProfileDetails
                ? ' — profile details are on; every business is exported (adds a little extra time per business).'
                : '') +
            (input.enableContactDiscovery ? ' Contact discovery is on (adds extra time per business).' : ''),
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
    } catch {
        // Fixed user-facing sentence only — never the raw error.
        errors.push('Part of the run could not be completed. Try again shortly.');
        log.error('Part of the run could not be completed. Try again shortly.');
    }

    return {
        totalPushed,
        tasksRequested: input.searchTasks.length,
        tasksCompleted,
        profileDetailsEnabled: input.enableProfileDetails,
        contactDiscoveryEnabled: input.enableContactDiscovery,
        errors,
        spendingLimitReached,
        paywall: paywallObj,
    };
}
