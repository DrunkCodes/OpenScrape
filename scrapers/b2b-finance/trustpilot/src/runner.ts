/**
 * Validate input, run the enabled features, aggregate a summary.
 *
 * Key properties:
 *  - Results stream to the dataset one chunk at a time (low RAM on long runs).
 *  - Company details ENRICH every record — they never filter rows out, so the
 *    output count stays predictable regardless of how much detail exists.
 *  - The free-tier gate (utils/paywall.ts) is applied before any collection work
 *    and before any per-result charging.
 */
import { runCategoryBrowse } from './features/categoryBrowse.js';
import { runCompanySearch } from './features/companySearch.js';
import { runReviews } from './features/reviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import type { FeatureContext } from './features/types.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, RunLogger, RunSummary } from './types.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';
import type { TrustpilotClient } from './utils/trustpilotClient.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableCompanySearch) features.push('company_search');
    if (input.enableCategoryBrowse) features.push('category_browse');
    if (input.enableReviews) features.push('reviews');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableCompanyDetails) features.push('company_details');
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
    const discoveryFeatures = getEnabledFeatures(input).filter((f) => f !== 'company_details');
    if (!discoveryFeatures.length) {
        throw new Error(
            'No features enabled. Enable Company search (with at least one keyword), Category browse, Reviews, or Scrape By URL.',
        );
    }

    if (input.enableCompanySearch && !input.searchTasks.length) {
        throw new Error(
            'Company search is enabled but no search tasks are defined. Add at least one row with a company keyword (e.g. "stripe"), or turn the feature off.',
        );
    }
    if (input.enableCategoryBrowse && !input.categories.length) {
        throw new Error('Category browse is enabled but no categories were provided.');
    }
    if (input.enableReviews && !input.reviewUrls.length) {
        throw new Error('Reviews is enabled but no company links were provided.');
    }
    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Scrape By URL is enabled but the company link list is empty.');
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https address.');
    }
}

export async function runActor(
    rawInput: Record<string, unknown>,
    client: TrustpilotClient,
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

    const paywallObj: PaywallOutput = paywallOutput(paywall);

    // Blocked free user (FREE_TIER_MODE=block): stop before any work or charging.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            companiesPushed: 0,
            reviewsPushed: 0,
            tasksRequested: input.searchTasks.length,
            tasksCompleted: 0,
            companyDetailsEnabled: input.enableCompanyDetails,
            errors: [],
            spendingLimitReached: false,
            paywall: paywallObj,
        };
    }

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`,
        );
    }
    log.info(
        `Max items: ${input.maxItems}` +
            (input.enableCompanyDetails
                ? ' — company details are on; every company is exported (adds a little extra time per record).'
                : ''),
    );

    let spendingLimitReached = false;
    const errors: string[] = [];
    let companiesPushed = 0;
    let reviewsPushed = 0;
    let totalPushed = 0;
    let tasksCompleted = 0;

    const ctx: FeatureContext = {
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
                if (record.type === 'review') reviewsPushed += 1;
                else companiesPushed += 1;
            }
            return canContinue;
        },
        log,
    };

    try {
        // Establish the session once for the whole run.
        await client.warmUp();

        if (input.enableCompanySearch && input.searchTasks.length && !spendingLimitReached) {
            await runCompanySearch(input, client, ctx);
            tasksCompleted += input.searchTasks.length;
        }
        if (input.enableCategoryBrowse && input.categories.length && !spendingLimitReached) {
            await runCategoryBrowse(input, client, ctx);
        }
        if (input.enableReviews && input.reviewUrls.length && !spendingLimitReached) {
            await runReviews(input, client, ctx);
        }
        if (input.enableScrapeByUrl && input.scrapeUrls.length && !spendingLimitReached) {
            await runScrapeByUrl(input, client, ctx);
        }
    } catch {
        // Fixed user-facing sentence only — never the raw error.
        const message = 'Part of the run could not be completed. Try again shortly.';
        errors.push(message);
        log.error(message);
    }

    return {
        totalPushed,
        companiesPushed,
        reviewsPushed,
        tasksRequested: input.searchTasks.length,
        tasksCompleted,
        companyDetailsEnabled: input.enableCompanyDetails,
        errors,
        spendingLimitReached,
        paywall: paywallObj,
    };
}
